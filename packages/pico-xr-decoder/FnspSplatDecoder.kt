package dev.darkstring.pixel3dsplat

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class Vec3f(val x: Float, val y: Float, val z: Float)

data class SplatPointLight(
    val x: Float,
    val y: Float,
    val z: Float,
    val r: Float,
    val g: Float,
    val b: Float,
    val strength: Float,
    val falloffRadius: Float,
)

enum class SplatRenderPass {
    Beauty,
    SplatsSparse,
    Normals,
    Clay,
}

data class FnspHeader(
    val count: Int,
    val recordStride: Int,
    val boundsMin: FloatArray,
    val boundsMax: FloatArray,
    val headerBytes: Int,
)

data class FnspCloud(
    val header: FnspHeader,
    val rawBytes: ByteArray,
    val dataOffset: Int,
)

data class SplatMeshChunk(
    val positions: List<Vec3f>,
    val uvs: List<Pair<Float, Float>>,
    val colors: List<FloatArray>,
    val indices: List<Int>,
    val splatCount: Int,
)

/**
 * Pure JVM/Kotlin decoder for FNSP v1 surface Gaussian splat binaries (`*.splat.bin`).
 *
 * Designed for stereo VR/MR headsets (PICO Spatial SDK / Android XR / Filament):
 * - Emits 100% OPAQUE regular hexagonal Gaussian discs (6 vertices, 4 triangles per splat)
 *   for full GPU early-Z, zero alpha-test discard stall, and zero per-frame depth sorting.
 * - Replaces screen-space pixelation filters (which cause binocular disparity flicker in XR)
 *   with 3D world-space 4x4 Bayer ordered dithering baked directly into 5 tonal bands per vertex.
 */
object FnspSplatDecoder {
    private const val FNSP_MAGIC = 0x464E5350 // "FNSP" big-endian
    private const val FNSP_VERSION = 1
    private const val RECORD_STRIDE = 20
    private const val MAX_SPLATS_PER_CHUNK = 24_000
    const val VERTS_PER_SPLAT = 6
    const val INDICES_PER_SPLAT = 12

    private val HEX_COS = FloatArray(6) { k -> cos(k * (PI / 3.0)).toFloat() }
    private val HEX_SIN = FloatArray(6) { k -> sin(k * (PI / 3.0)).toFloat() }
    private val HEX_UV = Array(6) { k -> (0.5f + 0.48f * HEX_COS[k]) to (0.5f + 0.48f * HEX_SIN[k]) }

    private val RAMP_GAINS = floatArrayOf(0.50f, 0.73f, 0.95f, 1.12f, 1.28f)
    private val BAYER_4X4 = floatArrayOf(
        0f / 16f, 8f / 16f, 2f / 16f, 10f / 16f,
        12f / 16f, 4f / 16f, 14f / 16f, 6f / 16f,
        3f / 16f, 11f / 16f, 1f / 16f, 9f / 16f,
        15f / 16f, 7f / 16f, 13f / 16f, 5f / 16f,
    )

    fun parse(bytes: ByteArray): FnspCloud {
        require(bytes.size >= 12) { "FNSP buffer truncated" }
        val buf = ByteBuffer.wrap(bytes)
        val magic = buf.order(ByteOrder.BIG_ENDIAN).getInt(0)
        require(magic == FNSP_MAGIC) { "Invalid FNSP magic: 0x${magic.toString(16)}" }
        val version = buf.order(ByteOrder.LITTLE_ENDIAN).getInt(4)
        require(version == FNSP_VERSION) { "Unsupported FNSP version: $version" }
        val headerBytes = buf.order(ByteOrder.LITTLE_ENDIAN).getInt(8)
        require(headerBytes > 0 && headerBytes % 4 == 0 && 12 + headerBytes <= bytes.size) {
            "Invalid FNSP header size: $headerBytes"
        }
        val json = String(bytes, 12, headerBytes, Charsets.UTF_8)
        val count = parseIntField(json, "count")
        val stride = parseIntField(json, "recordStride")
        val boundsMin = parseFloatArray3(json, "boundsMin")
        val boundsMax = parseFloatArray3(json, "boundsMax")
        require(count in 1..450_000 && stride == RECORD_STRIDE) { "Invalid FNSP metadata" }
        require(bytes.size == 12 + headerBytes + count * RECORD_STRIDE) { "FNSP byte length mismatch" }
        return FnspCloud(
            header = FnspHeader(count, stride, boundsMin, boundsMax, headerBytes),
            rawBytes = bytes,
            dataOffset = 12 + headerBytes,
        )
    }

    fun buildPassChunks(
        cloud: FnspCloud,
        pass: SplatRenderPass = SplatRenderPass.Beauty,
        targetSplats: Int = defaultTargetSplats(pass),
        sunDirection: Vec3f = Vec3f(-0.62f, 0.75f, 0.22f),
        pointLights: List<SplatPointLight> = emptyList(),
        voxelScale: Float = 44f,
    ): List<SplatMeshChunk> {
        val count = cloud.header.count
        val safeTarget = targetSplats.coerceIn(500, count)
        val strideStep = max(1, count / safeTarget)
        val totalPlanned = (count + strideStep - 1) / strideStep
        val chunkCount = max(1, (totalPlanned + MAX_SPLATS_PER_CHUNK - 1) / MAX_SPLATS_PER_CHUNK)
        val splatsPerChunk = (totalPlanned + chunkCount - 1) / chunkCount

        val sunLen = sqrt(sunDirection.x * sunDirection.x + sunDirection.y * sunDirection.y + sunDirection.z * sunDirection.z)
            .coerceAtLeast(1e-5f)
        val sx = sunDirection.x / sunLen
        val sy = sunDirection.y / sunLen
        val sz = sunDirection.z / sunLen

        val bMin = cloud.header.boundsMin
        val bMax = cloud.header.boundsMax
        val stepX = (bMax[0] - bMin[0]) / 65535f
        val stepY = (bMax[1] - bMin[1]) / 65535f
        val stepZ = (bMax[2] - bMin[2]) / 65535f
        val data = cloud.rawBytes
        val baseOffset = cloud.dataOffset

        val radiusMul = when (pass) {
            SplatRenderPass.Beauty -> 2.8f
            SplatRenderPass.SplatsSparse -> 2.0f
            SplatRenderPass.Normals, SplatRenderPass.Clay -> 3.5f
        }
        val minRadius = if (pass == SplatRenderPass.SplatsSparse) 0.010f else 0.013f
        val maxRadius = if (pass == SplatRenderPass.SplatsSparse) 0.020f else 0.028f

        val chunks = ArrayList<SplatMeshChunk>(chunkCount)
        var positions = ArrayList<Vec3f>(splatsPerChunk * VERTS_PER_SPLAT)
        var uvs = ArrayList<Pair<Float, Float>>(splatsPerChunk * VERTS_PER_SPLAT)
        var colors = ArrayList<FloatArray>(splatsPerChunk * VERTS_PER_SPLAT)
        var indices = ArrayList<Int>(splatsPerChunk * INDICES_PER_SPLAT)
        var inChunk = 0

        var i = 0
        while (i < count) {
            if (inChunk >= splatsPerChunk) {
                chunks.add(SplatMeshChunk(positions, uvs, colors, indices, inChunk))
                positions = ArrayList(splatsPerChunk * VERTS_PER_SPLAT)
                uvs = ArrayList(splatsPerChunk * VERTS_PER_SPLAT)
                colors = ArrayList(splatsPerChunk * VERTS_PER_SPLAT)
                indices = ArrayList(splatsPerChunk * INDICES_PER_SPLAT)
                inChunk = 0
            }

            val at = baseOffset + i * RECORD_STRIDE
            val qx = (data[at].toInt() and 0xFF) or ((data[at + 1].toInt() and 0xFF) shl 8)
            val qy = (data[at + 2].toInt() and 0xFF) or ((data[at + 3].toInt() and 0xFF) shl 8)
            val qz = (data[at + 4].toInt() and 0xFF) or ((data[at + 5].toInt() and 0xFF) shl 8)
            val px = bMin[0] + qx * stepX
            val py = bMin[1] + qy * stepY
            val pz = bMin[2] + qz * stepZ

            var nx = data[at + 6].toInt() / 127f
            var ny = data[at + 7].toInt() / 127f
            var nz = data[at + 8].toInt() / 127f
            val nLen = sqrt(nx * nx + ny * ny + nz * nz)
            if (nLen > 1e-4f) {
                nx /= nLen; ny /= nLen; nz /= nLen
            } else {
                nx = 0f; ny = 1f; nz = 0f
            }

            val ao = (data[at + 9].toInt() and 0xFF) / 255f
            val cr = (data[at + 10].toInt() and 0xFF) / 255f
            val cg = (data[at + 11].toInt() and 0xFF) / 255f
            val cb = (data[at + 12].toInt() and 0xFF) / 255f
            val emissive = (data[at + 13].toInt() and 0xFF) / 255f
            val radius = ((data[at + 15].toInt() and 0xFF) * 0.0001f * radiusMul).coerceIn(minRadius, maxRadius)

            // Tangent basis perpendicular to analytical normal
            var ux: Float; var uy: Float; var uz: Float
            if (abs(ny) < 0.92f) {
                ux = nz; uy = 0f; uz = -nx
            } else {
                ux = 0f; uy = -nz; uz = ny
            }
            val uLen = sqrt(ux * ux + uy * uy + uz * uz).coerceAtLeast(1e-5f)
            ux /= uLen; uy /= uLen; uz /= uLen
            val vx = ny * uz - nz * uy
            val vy = nz * ux - nx * uz
            val vz = nx * uy - ny * ux

            val color = shadeSplat(pass, px, py, pz, cr, cg, cb, nx, ny, nz, ao, emissive, sx, sy, sz, pointLights, voxelScale)
            val baseVertex = positions.size

            // Deterministic ±0.4mm normal jitter prevents coplanar z-fighting
            val jitter = (((i * 2654435761L ushr 24) and 7L) - 3.5f) * 0.00011f
            val lift = 0.0022f + jitter
            val ox = px + nx * lift
            val oy = py + ny * lift
            val oz = pz + nz * lift

            for (k in 0 until 6) {
                val ca = HEX_COS[k] * radius
                val sa = HEX_SIN[k] * radius
                positions.add(Vec3f(ox + ux * ca + vx * sa, oy + uy * ca + vy * sa, oz + uz * ca + vz * sa))
                uvs.add(HEX_UV[k])
                colors.add(color)
            }

            // Regular hexagon triangle fan: (0,1,2), (0,2,3), (0,3,4), (0,4,5)
            for (tri in 1..4) {
                indices.add(baseVertex)
                indices.add(baseVertex + tri)
                indices.add(baseVertex + tri + 1)
            }

            inChunk++
            i += strideStep
        }

        if (inChunk > 0) chunks.add(SplatMeshChunk(positions, uvs, colors, indices, inChunk))
        return chunks
    }

    fun defaultTargetSplats(pass: SplatRenderPass): Int = when (pass) {
        SplatRenderPass.Beauty -> 70_000
        SplatRenderPass.SplatsSparse -> 24_000
        SplatRenderPass.Normals, SplatRenderPass.Clay -> 46_000
    }

    private fun bayerWorld3D(px: Float, py: Float, pz: Float, voxelScale: Float): Float {
        val gx = floor(px * voxelScale).toInt()
        val gy = floor(py * voxelScale).toInt()
        val gz = floor(pz * voxelScale).toInt()
        val bx = (gx + gz) and 3
        val by = (gy + (gz shr 1)) and 3
        return BAYER_4X4[bx + (by shl 2)]
    }

    /** Filament / PICO Spatial SDK expects LINEAR RGB in MeshModel.colors while FNSP stores sRGB. */
    private fun srgbToLinear(c: Float): Float {
        val v = c.coerceIn(0f, 1f)
        return if (v <= 0.04045f) v / 12.92f else ((v + 0.055f) / 1.055f).pow(2.4f)
    }

    private fun shadeSplat(
        pass: SplatRenderPass,
        px: Float, py: Float, pz: Float,
        r: Float, g: Float, b: Float,
        nx: Float, ny: Float, nz: Float,
        ao: Float, emissive: Float,
        sx: Float, sy: Float, sz: Float,
        pointLights: List<SplatPointLight>,
        voxelScale: Float,
    ): FloatArray {
        val ndotl = max(0f, nx * sx + ny * sy + nz * sz)
        val aoTerm = 0.34f + 0.66f * ao
        return when (pass) {
            SplatRenderPass.Normals -> floatArrayOf(
                (nx * 0.5f + 0.5f).coerceIn(0f, 1f),
                (ny * 0.5f + 0.5f).coerceIn(0f, 1f),
                (nz * 0.5f + 0.5f).coerceIn(0f, 1f),
                1f,
            )
            SplatRenderPass.Clay -> {
                val bayer = bayerWorld3D(px, py, pz, voxelScale) - 0.5f
                val raw = (0.26f + 0.72f * ndotl) * aoTerm + emissive * 0.22f
                val level = ((raw + bayer * 0.14f) * 4.5f).toInt().coerceIn(0, 4)
                val v = (0.22f + level * 0.17f).coerceIn(0.12f, 0.94f)
                floatArrayOf(
                    srgbToLinear(v),
                    srgbToLinear((v * 0.99f).coerceIn(0f, 1f)),
                    srgbToLinear((v * 0.94f).coerceIn(0f, 1f)),
                    1f,
                )
            }
            SplatRenderPass.Beauty, SplatRenderPass.SplatsSparse -> {
                val sky = (ny * 0.5f + 0.5f).coerceIn(0f, 1f)
                var lr = (0.48f + 0.14f * sky + 0.60f * ndotl) * aoTerm
                var lg = (0.50f + 0.16f * sky + 0.53f * ndotl) * aoTerm
                var lb = (0.50f + 0.18f * sky + 0.42f * ndotl) * aoTerm
                for (light in pointLights) {
                    val dx = light.x - px
                    val dy = light.y - py
                    val dz = light.z - pz
                    val dist2 = max(0.0004f, dx * dx + dy * dy + dz * dz)
                    val invDist = 1f / sqrt(dist2)
                    val facing = max(0.15f, (nx * dx + ny * dy + nz * dz) * invDist)
                    val atten = light.strength * facing / (1f + dist2 / (light.falloffRadius * light.falloffRadius) * 6f)
                    lr += light.r * atten
                    lg += light.g * atten
                    lb += light.b * atten
                }
                val luma = 0.2126f * lr + 0.7152f * lg + 0.0722f * lb
                val bayer = bayerWorld3D(px, py, pz, voxelScale) - 0.5f
                val band = ((luma - 0.42f) * 4.2f + 0.5f + bayer * 0.48f).toInt().coerceIn(0, 4)
                val gain = RAMP_GAINS[band]
                val tintScale = gain / luma.coerceAtLeast(0.18f)
                val outR = (r * lr * tintScale).let { it + (r * 1.12f - it) * emissive }.coerceIn(0f, 1f)
                val outG = (g * lg * tintScale).let { it + (g * 1.12f - it) * emissive }.coerceIn(0f, 1f)
                val outB = (b * lb * tintScale).let { it + (b * 1.12f - it) * emissive }.coerceIn(0f, 1f)
                floatArrayOf(srgbToLinear(outR), srgbToLinear(outG), srgbToLinear(outB), 1f)
            }
        }
    }

    private fun parseIntField(json: String, key: String): Int {
        val m = Regex("\"$key\"\\s*:\\s*(-?\\d+)").find(json)
            ?: throw IllegalArgumentException("Missing FNSP int field: $key")
        return m.groupValues[1].toInt()
    }

    private fun parseFloatArray3(json: String, key: String): FloatArray {
        val m = Regex("\"$key\"\\s*:\\s*\\[\\s*([^,\\]]+)\\s*,\\s*([^,\\]]+)\\s*,\\s*([^\\]]+)\\s*]").find(json)
            ?: throw IllegalArgumentException("Missing FNSP vec3 field: $key")
        return floatArrayOf(m.groupValues[1].toFloat(), m.groupValues[2].toFloat(), m.groupValues[3].toFloat())
    }
}

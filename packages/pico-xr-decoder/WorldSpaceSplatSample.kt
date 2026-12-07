package dev.darkstring.pixel3dsplat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import com.pico.spatial.core.ecs.BoundingBox
import com.pico.spatial.core.ecs.Entity
import com.pico.spatial.core.ecs.ModelComponent
import com.pico.spatial.core.ecs.resource.BlendingMode
import com.pico.spatial.core.ecs.resource.MaterialCullingMode
import com.pico.spatial.core.ecs.resource.MeshModel
import com.pico.spatial.core.ecs.resource.MeshResource
import com.pico.spatial.core.ecs.resource.TextureResource
import com.pico.spatial.core.ecs.resource.UnlitMaterial
import com.pico.spatial.core.math.Color4
import com.pico.spatial.core.math.Vector2
import com.pico.spatial.core.math.Vector3
import kotlin.math.exp

/**
 * Minimal PICO Spatial SDK reference showing how to mount FNSP v1 surface splats
 * as stereo-safe, zero-post-processing OPAQUE hexagonal Gaussian discs.
 */
object WorldSpaceSplatSample {

    /**
     * Generates a 32x32 pure opaque radial Gaussian dome luminance texture
     * (1.0 at core -> 0.78 at outer rim; alpha always 255 to preserve GPU early-Z).
     */
    fun createGaussianDomeTexture(): TextureResource {
        val size = 32
        val pixels = IntArray(size * size) { idx ->
            val nx = ((idx % size) + 0.5f) / size * 2f - 1f
            val ny = ((idx / size) + 0.5f) / size * 2f - 1f
            val r2 = (nx * nx + ny * ny).coerceAtMost(1f)
            val luma = ((0.78f + 0.22f * exp(-2.4f * r2)) * 255f).toInt().coerceIn(196, 255)
            Color.argb(255, luma, luma, luma)
        }
        val bitmap = Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
        return try {
            TextureResource.create(bitmap).apply { toGlobal() }
        } finally {
            bitmap.recycle()
        }
    }

    fun attachFnspChunks(
        context: Context,
        parent: Entity,
        assetPath: String,
        pass: SplatRenderPass = SplatRenderPass.Beauty,
        pointLights: List<SplatPointLight> = emptyList(),
    ): List<Entity> {
        val bytes = context.assets.open(assetPath).use { it.readBytes() }
        val cloud = FnspSplatDecoder.parse(bytes)
        val chunks = FnspSplatDecoder.buildPassChunks(cloud, pass = pass, pointLights = pointLights)

        val domeTexture = createGaussianDomeTexture()
        val material = UnlitMaterial(
            baseColorTexture = domeTexture,
            blendingMode = BlendingMode.OPAQUE,
            cullingMode = MaterialCullingMode.NONE,
        )
        val bounds = BoundingBox(center = Vector3(0f, 1.0f, 0f), halfExtent = Vector3(2.5f, 2.5f, 2.5f))

        return chunks.mapIndexed { index, chunk ->
            val meshModel = MeshModel(
                positions = chunk.positions.map { Vector3(it.x, it.y, it.z) },
                indices = chunk.indices,
                uv0 = chunk.uvs.map { Vector2(it.first, it.second) },
                colors = chunk.colors.map { Color4(it[0], it[1], it[2], it[3]) },
            )
            val meshRes = MeshResource.createWithMeshModel(meshModel, bounds, "FNSP_${pass.name}_$index")
            Entity().apply {
                setName("FnspSplatChunk_$index")
                components.set(ModelComponent(meshRes, listOf(material)))
                parent.addChild(this)
            }
        }
    }
}

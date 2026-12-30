package br.app.konglift

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.JavascriptInterface
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID

const val PICKED_DIR = "picked"
const val PICKED_COPY_LIMIT: Long = MAX_BACKUP_BYTES + 1L
private const val MAX_NAME_LENGTH = 120
private const val FALLBACK_NAME = "arquivo"

interface PickedSource {
    val displayName: String?

    fun open(): InputStream
}

class ContentResolverPickedSource(private val resolver: ContentResolver, private val uri: Uri) : PickedSource {
    override val displayName: String?
        get() =
            runCatching {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
                }
            }.getOrNull()

    override fun open(): InputStream = resolver.openInputStream(uri) ?: throw IOException("provedor não abriu o arquivo")
}

class PickedFileCopier(private val root: File, private val limit: Long = PICKED_COPY_LIMIT) {
    @Synchronized
    fun copy(source: PickedSource): File {
        clear()
        val dir = File(root, UUID.randomUUID().toString())
        if (!dir.mkdirs()) throw IOException("não foi possível criar a pasta da cópia")
        val target = File(dir, safePickedName(source.displayName))
        try {
            source.open().use { input -> target.outputStream().use { output -> copyLimited(input, output, limit) } }
        } catch (error: Exception) {
            dir.deleteRecursively()
            throw error
        }
        return target
    }

    @Synchronized
    fun clear() {
        root.listFiles()?.forEach { it.deleteRecursively() }
    }
}

class AndroidFilesBridge(private val release: () -> Unit) {
    @JavascriptInterface
    fun releasePickedFiles() = release()

    companion object {
        const val JS_NAME = "AndroidFiles"
    }
}

internal fun copyLimited(input: InputStream, output: OutputStream, limit: Long): Long {
    val buffer = ByteArray(64 * 1024)
    var total = 0L
    while (total < limit) {
        val read = input.read(buffer, 0, minOf(buffer.size.toLong(), limit - total).toInt())
        if (read < 0) break
        output.write(buffer, 0, read)
        total += read
    }
    return total
}

internal fun safePickedName(name: String?): String {
    val cleaned = name.orEmpty().replace(Regex("[/\\\\\u0000]"), "_").trim().take(MAX_NAME_LENGTH)
    return if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") FALLBACK_NAME else cleaned
}

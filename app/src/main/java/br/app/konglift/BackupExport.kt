package br.app.konglift

import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.Executor

const val MAX_BACKUP_BYTES = 10 * 1024 * 1024
const val BACKUP_MIME_TYPE = "application/json"
private val REQUEST_ID_PATTERN = Regex("^[0-9]{1,9}$")
private val FILE_NAME_PATTERN = Regex("^[A-Za-z0-9._-]{1,64}\\.json$")

interface ExportDocuments<D> {
    fun size(document: D): Long?

    fun openForTruncatedWrite(document: D): OutputStream?

    fun openForRead(document: D): InputStream?

    fun delete(document: D): Boolean

    fun displayName(document: D): String?
}

sealed interface ExportResult {
    data class Saved(val requestId: String, val name: String) : ExportResult
    data class Cancelled(val requestId: String) : ExportResult
    data class Failed(
        val requestId: String?,
        val reason: String,
        val name: String?,
        val emptyFileRemoved: Boolean?,
        val existingFileKept: Boolean = false,
    ) : ExportResult

    fun toScript(): String {
        val fields =
            when (this) {
                is Saved -> listOf("requestId" to q(requestId), "status" to q("saved"), "name" to q(name))
                is Cancelled -> listOf("requestId" to q(requestId), "status" to q("cancelled"))
                is Failed ->
                    listOf(
                        "requestId" to (requestId?.let(::q) ?: "null"),
                        "status" to q("error"),
                        "reason" to q(reason),
                        "name" to (name?.let(::q) ?: "null"),
                        "emptyFileRemoved" to (emptyFileRemoved?.toString() ?: "null"),
                        "existingFileKept" to existingFileKept.toString(),
                    )
            }
        val payload = fields.joinToString(",", "{", "}") { (key, value) -> "\"$key\":$value" }
        return "typeof window.onAndroidBackupResult === 'function' && window.onAndroidBackupResult($payload)"
    }

    private fun q(text: String) = StorageEnvelope.quote(text)

    companion object {
        const val REASON_WRITE_FAILED = "write-failed"
        const val REASON_PICKER_UNAVAILABLE = "picker-unavailable"
        const val REASON_INTERRUPTED = "interrupted"
    }
}

class ResultDelivery(private val post: (String) -> Unit) {
    private var ready = false
    private var closed = false
    private val queue = mutableListOf<String>()

    @Synchronized
    fun deliver(result: ExportResult) {
        if (closed) return
        if (ready) post(result.toScript()) else queue += result.toScript()
    }

    @Synchronized
    fun markReady() {
        if (closed || ready) return
        ready = true
        queue.forEach(post)
        queue.clear()
    }

    @Synchronized
    fun close() {
        closed = true
        queue.clear()
    }
}

class BackupExportCoordinator<D : Any>(
    private val mainExecutor: Executor,
    private val ioExecutor: Executor,
    private val documents: ExportDocuments<D>,
    private val delivery: ResultDelivery,
    private val launchPicker: (String) -> Unit,
    private val maxBytes: Int = MAX_BACKUP_BYTES,
) {
    private class Pending(val requestId: String, val name: String, val bytes: ByteArray) {
        var writing = false
    }

    private var pending: Pending? = null

    fun begin(requestId: String?, name: String?, content: String?): Boolean {
        delivery.markReady()
        if (requestId == null || name == null || content == null) return false
        if (!REQUEST_ID_PATTERN.matches(requestId) || !FILE_NAME_PATTERN.matches(name)) return false
        if (content.length > maxBytes) return false
        val bytes = content.toByteArray(Charsets.UTF_8)
        if (bytes.size > maxBytes) return false
        val request = Pending(requestId, name, bytes)
        synchronized(this) {
            if (pending != null) return false
            pending = request
        }
        mainExecutor.execute {
            try {
                launchPicker(name)
            } catch (error: RuntimeException) {
                finish(request, ExportResult.Failed(requestId, ExportResult.REASON_PICKER_UNAVAILABLE, null, null))
            }
        }
        return true
    }

    fun onDocumentChosen(document: D?) {
        val request: Pending?
        synchronized(this) {
            request = pending
            if (request?.writing == true) return
            if (request != null && document != null) request.writing = true
        }
        when {
            request == null && document != null -> ioExecutor.execute { discardOrphan(document) }
            request == null -> Unit
            document == null -> finish(request, ExportResult.Cancelled(request.requestId))
            else -> ioExecutor.execute { write(request, document) }
        }
    }

    fun markReady() = delivery.markReady()

    private fun write(request: Pending, document: D) {
        val confirmedEmpty = attempt { documents.size(document) } == 0L
        val written = attempt { documents.openForTruncatedWrite(document)?.use { it.write(request.bytes); it.flush() } != null } == true
        if (written && readBackMatches(document, request.bytes)) {
            finish(request, ExportResult.Saved(request.requestId, attempt { documents.displayName(document) } ?: request.name))
            return
        }
        finish(request, cleanUp(request.requestId, ExportResult.REASON_WRITE_FAILED, document, confirmedEmpty))
    }

    private fun readBackMatches(document: D, expected: ByteArray): Boolean {
        val actual = attempt { documents.openForRead(document)?.use { it.readBytes() } } ?: return true
        return actual.contentEquals(expected)
    }

    private fun discardOrphan(document: D) {
        val confirmedEmpty = attempt { documents.size(document) } == 0L
        delivery.deliver(cleanUp(null, ExportResult.REASON_INTERRUPTED, document, confirmedEmpty))
    }

    private fun cleanUp(requestId: String?, reason: String, document: D, confirmedEmpty: Boolean): ExportResult.Failed {
        val name = attempt { documents.displayName(document) }
        return if (confirmedEmpty) {
            ExportResult.Failed(requestId, reason, name, attempt { documents.delete(document) } == true)
        } else {
            ExportResult.Failed(requestId, reason, name, null, existingFileKept = true)
        }
    }

    private fun <T> attempt(action: () -> T): T? =
        try {
            action()
        } catch (error: Exception) {
            null
        }

    private fun finish(request: Pending, result: ExportResult) {
        synchronized(this) {
            if (pending === request) pending = null
        }
        delivery.deliver(result)
    }
}

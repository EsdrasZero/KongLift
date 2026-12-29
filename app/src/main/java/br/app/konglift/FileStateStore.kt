package br.app.konglift

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption

const val MAX_STATE_BYTES = 1024 * 1024
const val STATE_FILE_NAME = "state.json"
private const val TEMP_SUFFIX = ".tmp"
private const val BACKUP_PREFIX = "state.backup."
private const val BACKUP_SUFFIX = ".json"
private val TIMESTAMP_PATTERN = Regex("^[0-9]{1,20}$")
private const val SAFETY_PREFIX = "state.pre-restore."
private val SAFETY_NAME_PATTERN = Regex("^state\\.pre-restore\\.([0-9]{1,18})\\.json$")
const val SAFETY_COPIES_KEPT = 3

sealed interface LoadResult {
    data object Missing : LoadResult
    data class Found(val content: String) : LoadResult
    data class Failed(val reason: String) : LoadResult
}

sealed interface SafetyCopyResult {
    data object Missing : SafetyCopyResult
    data class Found(val name: String, val timestamp: Long, val content: String) : SafetyCopyResult
    data class Failed(val reason: String) : SafetyCopyResult
}

fun interface BytesWriter {
    @Throws(IOException::class)
    fun write(output: OutputStream, bytes: ByteArray)
}

fun interface FileMover {
    @Throws(IOException::class)
    fun move(source: Path, target: Path)
}

class FileStateStore(
    private val directory: File,
    private val maxBytes: Int = MAX_STATE_BYTES,
    private val writer: BytesWriter = BytesWriter { output, bytes -> output.write(bytes) },
    private val mover: FileMover = FileMover { source, target ->
        Files.move(source, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    },
) {
    private val stateFile = File(directory, STATE_FILE_NAME)

    @Synchronized
    fun load(): LoadResult =
        try {
            if (stateFile.exists()) LoadResult.Found(stateFile.readText(Charsets.UTF_8)) else LoadResult.Missing
        } catch (error: IOException) {
            LoadResult.Failed(error.javaClass.simpleName)
        }

    @Synchronized
    fun save(content: String): Boolean {
        if (content.length > maxBytes) return false
        val bytes = content.toByteArray(Charsets.UTF_8)
        if (bytes.size > maxBytes) return false
        return writeAtomically(stateFile, bytes)
    }

    @Synchronized
    fun archiveCorrupted(timestamp: String): String? {
        if (!TIMESTAMP_PATTERN.matches(timestamp)) return null
        val backupFile = File(directory, "$BACKUP_PREFIX$timestamp$BACKUP_SUFFIX")
        return try {
            if (stateFile.exists()) {
                if (!writeAtomically(backupFile, stateFile.readBytes())) return null
                if (!stateFile.delete()) return null
                syncDirectory()
            }
            backupFile.name
        } catch (error: IOException) {
            null
        }
    }

    @Synchronized
    fun saveSafetyCopy(timestamp: String): String? {
        if (!TIMESTAMP_PATTERN.matches(timestamp)) return null
        val requested = timestamp.toLongOrNull() ?: return null
        return try {
            if (!stateFile.exists()) return ""
            val newest = safetyStampsNewestFirst()?.firstOrNull()
            val stamp = if (newest == null) requested else maxOf(requested, newest + 1)
            val copyFile = safetyFile(stamp)
            if (writeAtomically(copyFile, stateFile.readBytes())) copyFile.name else null
        } catch (error: IOException) {
            null
        }
    }

    @Synchronized
    fun discardSafetyCopy(name: String): Boolean {
        if (!SAFETY_NAME_PATTERN.matches(name)) return false
        val copyFile = File(directory, name)
        val removed = !copyFile.exists() || copyFile.delete()
        syncDirectory()
        return removed
    }

    @Synchronized
    fun pruneSafetyCopies(): Boolean {
        val stamps = safetyStampsNewestFirst() ?: return false
        val removed = stamps.drop(SAFETY_COPIES_KEPT).map { safetyFile(it).delete() }.all { it }
        syncDirectory()
        return removed
    }

    @Synchronized
    fun loadLatestSafetyCopy(): SafetyCopyResult {
        if (!directory.exists()) return SafetyCopyResult.Missing
        val newest = (safetyStampsNewestFirst() ?: return SafetyCopyResult.Failed("IOException")).firstOrNull()
            ?: return SafetyCopyResult.Missing
        val copyFile = safetyFile(newest)
        return try {
            SafetyCopyResult.Found(copyFile.name, newest, copyFile.readText(Charsets.UTF_8))
        } catch (error: IOException) {
            SafetyCopyResult.Failed(error.javaClass.simpleName)
        }
    }

    private fun safetyFile(stamp: Long) = File(directory, "$SAFETY_PREFIX$stamp$BACKUP_SUFFIX")

    private fun safetyStampsNewestFirst(): List<Long>? {
        if (!directory.exists()) return emptyList()
        val names = directory.list() ?: return null
        return names.mapNotNull { SAFETY_NAME_PATTERN.matchEntire(it)?.groupValues?.get(1)?.toLongOrNull() }.sortedDescending()
    }

    private fun writeAtomically(target: File, bytes: ByteArray): Boolean {
        val tempFile = File(directory, target.name + TEMP_SUFFIX)
        return try {
            directory.mkdirs()
            FileOutputStream(tempFile).use { output ->
                writer.write(output, bytes)
                output.flush()
                output.fd.sync()
            }
            mover.move(tempFile.toPath(), target.toPath())
            syncDirectory()
            true
        } catch (error: IOException) {
            tempFile.delete()
            false
        }
    }

    private fun syncDirectory() {
        try {
            FileChannel.open(directory.toPath(), StandardOpenOption.READ).use { it.force(true) }
        } catch (ignored: IOException) {
        }
    }
}

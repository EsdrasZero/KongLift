package br.app.konglift

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import java.io.InputStream
import java.io.OutputStream

const val TRUNCATE_WRITE_MODE = "wt"

class ContentResolverDocuments(private val resolver: ContentResolver) : ExportDocuments<Uri> {
    override fun size(document: Uri): Long? =
        resolver.query(document, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null
        }

    override fun openForTruncatedWrite(document: Uri): OutputStream? = resolver.openOutputStream(document, TRUNCATE_WRITE_MODE)

    override fun openForRead(document: Uri): InputStream? = resolver.openInputStream(document)

    override fun delete(document: Uri): Boolean = DocumentsContract.deleteDocument(resolver, document)

    override fun displayName(document: Uri): String? =
        resolver.query(document, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
        }
}

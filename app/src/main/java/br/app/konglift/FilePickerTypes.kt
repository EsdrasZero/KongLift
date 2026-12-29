package br.app.konglift

object FilePickerTypes {
    const val DEFAULT_TYPE = "text/html"
    const val ANY_TYPE = "*/*"
    private val BACKUP_MARKERS = setOf(BACKUP_MIME_TYPE, ".json")

    fun mimeTypesFor(acceptTypes: Array<String>?): Array<String> {
        val entries = acceptTypes.orEmpty().flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
        if (entries.any { it in BACKUP_MARKERS }) return arrayOf(ANY_TYPE)
        return entries.filter { '/' in it }.distinct().ifEmpty { listOf(DEFAULT_TYPE) }.toTypedArray()
    }
}

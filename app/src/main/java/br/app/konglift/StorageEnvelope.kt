package br.app.konglift

object StorageEnvelope {
    fun encode(result: LoadResult): String =
        when (result) {
            LoadResult.Missing -> """{"found":false}"""
            is LoadResult.Found -> """{"found":true,"content":${quote(result.content)}}"""
            is LoadResult.Failed -> """{"error":${quote(result.reason)}}"""
        }

    fun encode(result: SafetyCopyResult): String =
        when (result) {
            SafetyCopyResult.Missing -> """{"found":false}"""
            is SafetyCopyResult.Found ->
                """{"found":true,"name":${quote(result.name)},"timestamp":${result.timestamp},"content":${quote(result.content)}}"""
            is SafetyCopyResult.Failed -> """{"error":${quote(result.reason)}}"""
        }

    internal fun quote(text: String): String =
        buildString(text.length + 2) {
            append('"')
            for (char in text) {
                when {
                    char == '"' -> append("\\\"")
                    char == '\\' -> append("\\\\")
                    char < ' ' || char == '\u2028' || char == '\u2029' ->
                        append("\\u").append(char.code.toString(16).padStart(4, '0'))
                    else -> append(char)
                }
            }
            append('"')
        }
}

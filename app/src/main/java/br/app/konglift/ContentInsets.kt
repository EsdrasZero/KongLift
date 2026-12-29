package br.app.konglift

data class ContentPadding(val left: Int, val top: Int, val right: Int, val bottom: Int)

fun contentPadding(barsLeft: Int, barsTop: Int, barsRight: Int, barsBottom: Int, imeBottom: Int): ContentPadding =
    ContentPadding(barsLeft, barsTop, barsRight, maxOf(barsBottom, imeBottom))

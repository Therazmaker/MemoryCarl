package com.memorycarl.widgets

/** Una tecla: lo que escribe (o una acción especial) y cuánto ancho ocupa. */
data class Key(val label: String, val code: String = label, val weight: Float = 1f) {
    val isChar get() = !code.startsWith("@")
}

/** Las pantallas del teclado. */
enum class Layer { LETTERS, SYMBOLS, SYMBOLS2, EMOJI }

/** Mayúsculas: apagada, solo la próxima letra (un toque o al empezar frase) o fija (doble toque). */
enum class Shift { OFF, ONCE, LOCK }

/**
 * Las teclas del teclado en español y sus reglas, sin nada de Android (así se prueban solas).
 * Códigos especiales: @shift @del @enter @space @sym @sym2 @abc @emoji
 */
object KeyLayout {
    const val SHIFT = "@shift"
    const val DEL = "@del"
    const val ENTER = "@enter"
    const val SPACE = "@space"
    const val SYM = "@sym"
    const val SYM2 = "@sym2"
    const val ABC = "@abc"
    const val EMOJI = "@emoji"

    private fun chars(s: String) = s.split(" ").map { Key(it) }

    private fun bottom(switch: Key) = listOf(
        switch,
        Key("😊", EMOJI),
        Key(","),
        Key("espacio", SPACE, 4.5f),
        Key("."),
        Key("↵", ENTER, 1.5f),
    )

    val letters: List<List<Key>> = listOf(
        chars("q w e r t y u i o p"),
        chars("a s d f g h j k l ñ"),
        listOf(Key("⇧", SHIFT, 1.5f)) + chars("z x c v b n m") + Key("⌫", DEL, 1.5f),
        bottom(Key("?123", SYM, 1.5f)),
    )

    val symbols: List<List<Key>> = listOf(
        chars("1 2 3 4 5 6 7 8 9 0"),
        chars("@ # $ _ & - + ( ) /"),
        listOf(Key("=\\<", SYM2, 1.5f)) + chars("* \" ' : ; ! ?") + Key("⌫", DEL, 1.5f),
        bottom(Key("ABC", ABC, 1.5f)),
    )

    val symbols2: List<List<Key>> = listOf(
        chars("~ ` | • √ π ÷ × ¶ ∆"),
        chars("€ £ ¥ ^ ° = { } [ ]"),
        listOf(Key("?123", SYM, 1.5f)) + chars("\\ © ® ™ % ¿ ¡") + Key("⌫", DEL, 1.5f),
        bottom(Key("ABC", ABC, 1.5f)),
    )

    val emojis: List<String> = (
        "😂 ❤️ 🥰 😍 😊 🙏 😭 😘 👍 😅 🤣 🥺 😁 😉 😎 🤔 " +
            "😴 😋 🤗 🙈 😳 😢 😡 🤦 🤷 🙌 👏 💪 🤞 ✌️ 👌 👋 " +
            "💕 💖 💗 💜 🖤 💔 🔥 ✨ 🎉 🥳 🎂 🎁 🌸 🌹 ☀️ 🌙 " +
            "☕ 🍕 🍔 🍺 🍷 🐶 🐱 💯 ✅ ❌ ⚠️ 📍 🏠 🚗 ⏰ 📞"
        ).split(" ")

    fun rows(layer: Layer): List<List<Key>> = when (layer) {
        Layer.LETTERS -> letters
        Layer.SYMBOLS -> symbols
        Layer.SYMBOLS2 -> symbols2
        Layer.EMOJI -> emptyList()
    }

    /** Mantener apretada una tecla: tildes y signos de apertura. */
    val longPress: Map<String, String> = mapOf(
        "a" to "á", "e" to "é", "i" to "í", "o" to "ó", "u" to "ú", "n" to "ñ", "c" to "ç",
        "?" to "¿", "!" to "¡", "." to "…", "," to ";", "-" to "—", "$" to "S/", "0" to "°",
        "1" to "¹", "2" to "²", "3" to "³",
    )

    fun longPressFor(label: String): String? {
        val lower = label.lowercase()
        val alt = longPress[lower] ?: longPress[label] ?: return null
        return if (label != lower) alt.uppercase() else alt
    }

    /** Cómo se ve la letra según las mayúsculas. */
    fun display(label: String, shift: Shift): String =
        if (shift != Shift.OFF && label.length == 1 && label[0].isLetter()) label.uppercase() else label

    /** Toque en ⇧: apagada → una letra; una letra → (doble toque rápido) fija o apagada; fija → apagada. */
    fun nextShift(current: Shift, doubleTap: Boolean): Shift = when (current) {
        Shift.OFF -> Shift.ONCE
        Shift.ONCE -> if (doubleTap) Shift.LOCK else Shift.OFF
        Shift.LOCK -> Shift.OFF
    }

    /** Después de escribir una letra: la mayúscula de "una vez" se apaga. */
    fun afterChar(current: Shift): Shift = if (current == Shift.ONCE) Shift.OFF else current

    /**
     * Doble espacio = punto: si lo anterior termina en letra/número/emoji + un espacio (y no ya en
     * punto), el segundo espacio se vuelve ". ".
     */
    fun doubleSpaceToPeriod(before: CharSequence): Boolean {
        if (before.length < 2 || before[before.length - 1] != ' ') return false
        val prev = before[before.length - 2]
        return !prev.isWhitespace() && prev !in ".,;:!?¡¿…"
    }
}

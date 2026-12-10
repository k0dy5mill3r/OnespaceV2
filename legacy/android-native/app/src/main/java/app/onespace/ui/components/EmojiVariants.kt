package app.onespace.ui.components

/** Emoji that come in families of colors; holding any of them in the picker offers the rest. */
private val ColorFamilies = listOf(
    "❤️ 🩷 🧡 💛 💚 🩵 💙 💜 🤎 🖤 🩶 🤍",
    "🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪",
    "🟥 🟧 🟨 🟩 🟦 🟪 🟫 ⬛ ⬜",
    "🔷 🔶 🔹 🔸",
    "📕 📙 📒 📗 📘 📓 📔",
    "🌷 🌹 🌺 🌸 🌼 🌻 🪻 💐",
    "🚗 🚙 🚕 🚓 🏎️ 🚐 🛻",
    "🍎 🍏 🍐 🍊 🍋",
    "🍂 🍁 🌿 🍃 🌱",
    "🍀 ☘️",
    "⭐ 🌟 ✨ 💫",
    "💧 💦",
    "☕ 🍵",
    "🍷 🍸 🍹 🥂",
    "🔒 🔓 🔐",
    "📌 📍",
    "🎈 🎀 🎁",
).map { f -> f.split(' ').filter { it.isNotBlank() } }

/** Hands and people that take the five skin tones. */
private val SkinTone = setOf("👋", "👍", "👎", "🙏", "💪", "✌️", "🙌", "👏", "🤞", "👌", "✋", "🤙", "👶", "🧒", "🧑")
private val Tones = listOf("🏻", "🏼", "🏽", "🏾", "🏿")

/** The other colors [emoji] comes in (including itself, first), or an empty list when there are none. */
fun emojiVariants(emoji: String): List<String> {
    if (emoji in SkinTone) {
        val base = emoji.replace("️", "")
        return listOf(emoji) + Tones.map { base + it }
    }
    val family = ColorFamilies.firstOrNull { emoji in it } ?: return emptyList()
    return listOf(emoji) + family.filter { it != emoji }
}

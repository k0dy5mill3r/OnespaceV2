package app.onespace

import app.onespace.data.db.BlockType
import app.onespace.data.transfer.markdown.MdBlock
import app.onespace.data.transfer.markdown.parseMarkdown
import app.onespace.data.transfer.markdown.toMarkdown
import org.junit.Assert.assertEquals
import org.junit.Test

class MarkdownRoundTripTest {
    @Test fun everyStyleComesBack() {
        val blocks = listOf(
            MdBlock(BlockType.H1, "Kitchen plan"),
            MdBlock(BlockType.PARAGRAPH, "First line\nsecond line of the same paragraph"),
            MdBlock(BlockType.PARAGRAPH, "# not a heading"),
            MdBlock(BlockType.PARAGRAPH, "- not a bullet"),
            MdBlock(BlockType.PARAGRAPH, "1. not a number"),
            MdBlock(BlockType.PARAGRAPH, "> not a quote"),
            MdBlock(BlockType.H2, "Materials"),
            MdBlock(BlockType.BULLET, "Tile"),
            MdBlock(BlockType.BULLET, "Grout", indent = 1),
            MdBlock(BlockType.BULLET, "Sanded", indent = 2),
            MdBlock(BlockType.NUMBERED, "Measure"),
            MdBlock(BlockType.NUMBERED, "Sub step", indent = 1),
            MdBlock(BlockType.NUMBERED, "Order"),
            MdBlock(BlockType.TODO, "Call plumber", checked = true),
            MdBlock(BlockType.TODO, "Pick paint", indent = 1),
            MdBlock(BlockType.H3, "Notes"),
            MdBlock(BlockType.QUOTE, "Measure twice\ncut once"),
            MdBlock(BlockType.CALLOUT, "Permit needed\nbefore March"),
            MdBlock(BlockType.CODE, "a = 1\n\nb = ```2```"),
            MdBlock(BlockType.DIVIDER, ""),
            MdBlock(BlockType.LINK, "https://example.com/x"),
            MdBlock(BlockType.IMAGE, "attachments/photo one.jpg"),
            MdBlock(BlockType.PARAGRAPH, "Some **bold** and *italic* text"),
        )
        val md = toMarkdown(blocks, mapOf("title" to "Kitchen", "icon" to "🏠", "color" to "Rose"))
        println(md)
        val back = parseMarkdown(md)
        assertEquals(blocks, back.blocks)
        assertEquals("Rose", back.frontMatter["color"])
        assertEquals("🏠", back.frontMatter["icon"])
    }
}

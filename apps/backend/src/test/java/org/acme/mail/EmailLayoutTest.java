package org.acme.mail;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The branded mail layout: escaping, and HTML/text parity. */
class EmailLayoutTest {

    private EmailLayout.Builder layout() {
        return EmailLayout.builder().appUrl("https://app.example.com");
    }

    @Test
    @DisplayName("user content is escaped into the HTML part")
    void escapesUserContent() {
        var mail = layout()
            .heading("Survey <script>alert(1)</script>")
            .paragraph("Owner \"O'Brien\" & co")
            .build();

        assertFalse(mail.html().contains("<script>"), "no raw markup from user content");
        assertTrue(mail.html().contains("&lt;script&gt;"));
        assertTrue(mail.html().contains("&quot;O&#39;Brien&quot; &amp; co"));
        // The text part is not markup, so it keeps the original characters.
        assertTrue(mail.text().contains("Owner \"O'Brien\" & co"));
    }

    @Test
    @DisplayName("every link survives in the plain-text part")
    void textPartKeepsLinks() {
        var mail = layout()
            .button("Open results", "https://app.example.com/surveys/1/results")
            .footerLink("Unsubscribe", "https://app.example.com/u/1")
            .build();

        assertTrue(mail.text().contains("Open results: "
            + "https://app.example.com/surveys/1/results"));
        assertTrue(mail.text().contains("Unsubscribe: https://app.example.com/u/1"));
        assertTrue(mail.html().contains("href=\"https://app.example.com/surveys/1/results\""));
    }

    @Test
    @DisplayName("blank and null blocks are dropped instead of rendering empty")
    void skipsEmptyBlocks() {
        var mail = layout()
            .heading("Title")
            .paragraph(null)
            .muted("  ")
            .bullets(List.of())
            .button("Go", null)
            .build();

        assertFalse(mail.html().contains("<p style"), "no empty paragraphs");
        assertFalse(mail.html().contains("<ul"), "no empty list");
        assertTrue(mail.text().startsWith("Title"));
    }

    /**
     * § 35a GmbHG wants the particulars on the letter itself. A link to an
     * imprint is what this footer had, and a link is one click away rather
     * than on the letter.
     */
    @Test
    @DisplayName("the Pflichtangaben are printed in both parts, not only linked")
    void carriesTheLegalFooterInBothParts() {
        var mail = layout()
            .footerLink("Impressum", "https://example.com/impressum")
            .legalFooter(
                "Beispiel UG (haftungsbeschränkt)",
                "Sitz: Musterstadt",
                "Registergericht: Amtsgericht Musterstadt · HRB 12345",
                "Geschäftsführer: Erika Mustermann")
            .heading("Hello")
            .build();

        for (String part : List.of(mail.html(), mail.text())) {
            assertTrue(part.contains("Beispiel UG (haftungsbeschränkt)"), part);
            assertTrue(part.contains("Sitz: Musterstadt"), part);
            assertTrue(part.contains("HRB 12345"), part);
            assertTrue(part.contains("Erika Mustermann"), part);
        }
        assertTrue(mail.html().contains("<br>"), "lines break in the HTML part");
    }

    /** A self-hosted install is somebody else's company; printing ours would be
     *  worse than printing none. */
    @Test
    @DisplayName("an install with no particulars configured prints none")
    void withoutParticularsPrintsNothing() {
        var mail = layout().legalFooter("", "  ", null).heading("Hello").build();

        assertFalse(mail.html().contains("HRB"), "nothing invented");
        assertTrue(mail.text().startsWith("Hello"));
    }

    @Test
    @DisplayName("the preheader is present but visually hidden")
    void rendersHiddenPreheader() {
        var mail = layout().preheader("Your code is 123456").heading("Verify").build();

        assertTrue(mail.html().contains("Your code is 123456"));
        assertTrue(mail.html().contains("display:none"));
    }

    private String linked(String text) {
        return layout().textWithLinks(text).build().html().replaceAll(" style=\"[^\"]*\"", "");
    }

    @Test
    @DisplayName("addresses and labelled links in the owner's text become clickable")
    void linksInText() {
        assertTrue(linked("Go to https://example.org/a?b=1&c=2.\nBye")
            .contains("Go to <a href=\"https://example.org/a?b=1&amp;c=2\">https://example.org/a?b=1&amp;c=2</a>.<br>Bye"));
        assertTrue(linked("(siehe www.example.org)")
            .contains("(siehe <a href=\"https://www.example.org\">www.example.org</a>)"));
        assertTrue(linked("[Zum <Plan>](https://example.org/plan_(1)), danke")
            .contains("<a href=\"https://example.org/plan_(1)\">Zum &lt;Plan&gt;</a> (example.org), danke"));
        assertTrue(linked("https://a.example https://b.example")
            .contains("<a href=\"https://a.example\">https://a.example</a> <a href=\"https://b.example\">https://b.example</a>"));
        assertTrue(layout().textWithLinks("[Plan $1](https://example.org/p)\nwww.example.org").build().text()
            .contains("Plan $1: https://example.org/p\nwww.example.org"));
    }

    @ParameterizedTest
    @DisplayName("a link ends where the address ends")
    @CsvSource(delimiter = '|', value = {
        "https://example.org\u00A0weiter | https://example.org",
        "https://example.org\u202Fweiter | https://example.org",
        "https://example.org/a\u200B | https://example.org/a",
        "https://bank.example\u200B.evil.example | https://bank.example.evil.example",
        "https://example.org/a[1] | https://example.org/a[1]",
        "›https://example.org/a‹ | https://example.org/a",
        "https://example.org,info@example.org | https://example.org",
        "(https://example.org/a_(b)) | https://example.org/a_(b)",
        "‚https://example.org/a‘… | https://example.org/a",
        "[siehe https://example.org/a] | https://example.org/a",
        "Anmeldung.https://example.org/a | https://example.org/a",
        "Auf https://example.org: hier | https://example.org",
        "https://example.org:8080/a | https://example.org:8080/a",
        "https://münchen.example/ä | https://münchen.example/ä",
        "https://mu\u0308nchen.example/a | https://münchen.example/a",
        "[ ](https://example.org) | https://example.org",
    })
    void linkBoundaries(String text, String url) {
        assertTrue(linked(text).contains("<a href=\"" + url + "\">" + url + "</a>"), linked(text));
    }

    @Test
    @DisplayName("a labelled link names its real host and hidden characters are dropped")
    void labelledLinksShowTheirTarget() {
        assertTrue(linked("[https://bank.example](https://evil.example/x)")
            .contains("<a href=\"https://evil.example/x\">https://bank.example</a> (evil.example)"));
        assertTrue(linked("[Login](https://bank.example" + "\u3164".repeat(4000) + ".evil.example/)")
            .contains("Login</a> (bank.example.evil.example)"));
        assertTrue(linked("www.example.org/?u=https://a.example")
            .contains("<a href=\"https://www.example.org/?u=https://a.example\">"));
        assertTrue(linked("[a\u202Eb](https://e.org/\u0000c\u2066)\r\nBye\u0001")
            .contains("<a href=\"https://e.org/c\">ab</a> (e.org)<br>Bye</p>"));
    }

    @Test
    @DisplayName("only web addresses are linked and they cannot break out of the attribute")
    void unsafeLinksStayText() {
        for (String text : List.of("[x](javascript:alert(1))", "[x](data:text/html,1)", "a@www.example.org", "[x] (y)", "[x](optional)", "www...", "https://",
            "https://bank.example@evil.example", "https://bank.example:pw@evil.example", "https://evil.example\\@bank.example",
            "[x](https://bank.example\\evil.example)", "https://evil.example%2Ebank.example/", "https://evil.example\u3002bank.example/",
            "[x](https://bank.example\u034F.evil.example/)")) {
            assertFalse(linked(text).split("<p>")[1].split("</p>")[0].contains("<a "), text);
        }
        assertTrue(linked("https://example.org/\"onclick=\"x").contains("href=\"https://example.org/\">"));
        assertTrue(linked("[x](https://example.org/\"onclick='x)").contains("href=\"https://example.org/&quot;onclick=&#39;x\">"));
        assertTrue(linked("[a](https://e.org/" + "x".repeat(4900) + ")").contains("x\">a</a> (e.org)"));
        assertTrue(linked("[a](https://e.org/" + "()".repeat(2400) + ")").contains("()\">a</a> (e.org)"));
    }
}

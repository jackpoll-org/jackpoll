package org.acme.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.acme.entity.Question;
import org.acme.entity.QuestionType;
import org.acme.entity.Section;
import org.acme.entity.Survey;
import org.acme.entity.SurveyResponse;
import org.acme.entity.SurveySettings;
import org.junit.jupiter.api.Test;

class ResponseHtmlContentTest {

    private static Question question(String id, QuestionType type, String title, String description, String sectionId) {
        var q = new Question();
        q.id = id;
        q.type = type;
        q.title = title;
        q.description = description;
        q.sectionId = sectionId;
        return q;
    }

    private static Section section(String id, String title, String description, int order) {
        var s = new Section();
        s.id = id;
        s.title = title;
        s.description = description;
        s.order = order;
        return s;
    }

    private static String render(List<Question> questions, List<Section> sections) {
        var survey = new Survey();
        survey.title = "Survey";
        survey.settings = new SurveySettings();
        survey.questions = new ArrayList<>(questions);
        survey.sections = sections;
        return new ResponseService().buildResponseHtml(survey, new SurveyResponse());
    }

    private static int count(String html, String needle) {
        return html.split(java.util.regex.Pattern.quote(needle), -1).length - 1;
    }

    @Test
    void skipsBlankPageHeadings() {
        var html = render(
            List.of(question("a", QuestionType.SHORT_ANSWER, "A", null, "s1"),
                question("b", QuestionType.SHORT_ANSWER, "B", null, "s2")),
            List.of(section("s1", "  ", " ", 0), section("s2", "", "", 1)));
        assertFalse(html.contains("<h2>"), html);
        assertFalse(html.contains("class=\"pd\""), html);
    }

    @Test
    void anEmptyContentBlockRendersNothing() {
        var html = render(List.of(
            question("info", QuestionType.CONTENT, " ", "  ", null),
            question("a", QuestionType.SHORT_ANSWER, "A", null, null)), List.of());
        assertEquals(1, count(html, "class=\"q\""), html);
    }

    @Test
    void contentBlocksPrintPlainTextWithoutMarkdownOrPipingTokens() {
        var html = render(List.of(
            question("info", QuestionType.CONTENT, "Hello {{name}}",
                "## Welcome **friend**\n\n- one _item_\n1. [a link](https://example.com)\n> `quoted` {{ x-1 }} <b>",
                null)), List.of());
        assertTrue(html.contains("Hello </div>"), html);
        assertTrue(html.contains("Welcome friend\n\n• one item\n1. a link\nquoted  &lt;b&gt;"), html);
        assertFalse(html.contains("{{"), html);
        assertFalse(html.contains("**") || html.contains("##") || html.contains("]("), html);
    }

    @Test
    void questionTitlesPrintWithoutFormattingMarkers() {
        var html = render(List.of(
            question("a", QuestionType.SHORT_ANSWER, "Is **this** ~~not~~ *snake_case*, **{{x}}**?", null, null)), List.of());
        assertTrue(html.contains("<div class=\"qt\">Is this not snake_case, ?</div>"), html);
    }

    @Test
    void pageHeadingsPrintWithoutFormattingMarkers() {
        var html = render(List.of(question("a", QuestionType.SHORT_ANSWER, "A", null, "s")),
            List.of(section("s", "**Your** team", "Read *closely*, 2 * 3", 0)));
        assertTrue(html.contains("<h2>Your team</h2><p class=\"pd\">Read closely, 2 * 3</p>"), html);
    }

    @Test
    void optionLabelsPrintWithoutMarkersButARespondentsTextStaysLiteral() {
        var survey = new Survey();
        survey.title = "Survey";
        survey.settings = new SurveySettings();
        survey.sections = List.of();
        var grid = question("grid", QuestionType.MULTIPLE_CHOICE_GRID, "G", null, null);
        grid.options = new ArrayList<>();
        for (var label : List.of("**Row**", "*Column*")) {
            var option = new org.acme.entity.QuestionOption();
            option.id = label;
            option.label = label;
            grid.options.add(option);
        }
        survey.questions = new ArrayList<>(List.of(grid, question("text", QuestionType.SHORT_ANSWER, "T", null, null)));
        var response = new SurveyResponse();
        response.answers = new ArrayList<>();
        java.util.Map.of("grid", java.util.Map.of("**Row**", "*Column*"), "text", "*x*").forEach((id, value) -> {
            var answer = new org.acme.entity.ResponseAnswer();
            answer.questionId = id;
            answer.value = value;
            response.answers.add(answer);
        });
        var html = new ResponseService().buildResponseHtml(survey, response);
        assertTrue(html.contains("<div class=\"qa\">Row: Column</div>"), html);
        assertTrue(html.contains("<div class=\"qa\">*x*</div>"), html);
    }

    @Test
    void choiceAnswersFromBeforeATypeSwitchPrintTheirLabels() {
        var survey = new Survey();
        survey.title = "Survey";
        survey.settings = new SurveySettings();
        survey.sections = List.of();
        survey.questions = new ArrayList<>();
        var response = new SurveyResponse();
        response.answers = new ArrayList<>();
        var values = java.util.Map.<QuestionType, Object>of(
            QuestionType.CHECKBOXES, "x", QuestionType.DROPDOWN, List.of("x"), QuestionType.MULTIPLE_CHOICE, List.of("x", "y"));
        values.forEach((type, value) -> {
            var q = question(type.name(), type, "Q", null, null);
            q.options = new ArrayList<>();
            for (var id : List.of("x", "y")) {
                var option = new org.acme.entity.QuestionOption();
                option.id = id;
                option.label = "Label " + id;
                q.options.add(option);
            }
            survey.questions.add(q);
            var answer = new org.acme.entity.ResponseAnswer();
            answer.questionId = q.id;
            answer.value = value;
            response.answers.add(answer);
        });
        var html = new ResponseService().buildResponseHtml(survey, response);
        assertEquals(2, count(html, "<div class=\"qa\">Label x</div>"), html);
        assertEquals(1, count(html, "<div class=\"qa\">Label x, Label y</div>"), html);
    }

    @Test
    void aContentBlockWithOnlyATitleHasNoEmptyBody() {
        var html = render(List.of(question("info", QuestionType.CONTENT, "Just a title", null, null)), List.of());
        assertTrue(html.contains("Just a title"), html);
        assertFalse(html.contains("class=\"qa\""), html);
    }
}

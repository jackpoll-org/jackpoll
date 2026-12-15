package org.acme.resource;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.nullValue;

import java.util.Collections;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

import org.acme.entity.QuestionOption;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import io.quarkus.narayana.jta.QuarkusTransaction;
import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.security.TestSecurity;
import io.restassured.http.ContentType;
import io.restassured.response.ValidatableResponse;

@QuarkusTest
@TestSecurity(user = "owner-type-switch")
class QuestionTypeSwitchTest {

    private static final String SURVEYS = "/api/v1/surveys";

    private String id;
    private String k;

    @BeforeEach
    void create() {
        id = given().contentType(ContentType.JSON).body("{\"title\":\"Switch\"}")
            .when().post(SURVEYS).then().statusCode(201).extract().path("data.id");
        k = id.substring(0, 8);
    }

    private void save(boolean quiz, String type, String extra) {
        given().contentType(ContentType.JSON)
            .body("""
                {"title":"Switch","status":"published",
                 "settings":{"isQuiz":%s,"allowMultipleResponses":true,"allowEditResponses":true},
                 "questions":[{"id":"q-%s","type":"%s","title":"Q","required":false,"order":0%s}]}
                """.formatted(quiz, k, type, extra))
            .when().put(SURVEYS + "/" + id).then().statusCode(200);
    }

    private String options(Integer capacity) {
        return ",\"options\":[{\"id\":\"a-%1$s\",\"label\":\"A\",\"capacity\":%2$s},{\"id\":\"b-%1$s\",\"label\":\"B\",\"capacity\":%2$s}]"
            .formatted(k, capacity);
    }

    private String key(String... correct) {
        return options(null) + ",\"points\":2,\"correctAnswers\":["
            + java.util.Arrays.stream(correct).map(c -> "\"" + c + "-" + k + "\"").collect(java.util.stream.Collectors.joining(",")) + "]";
    }

    private ValidatableResponse submit(String value) {
        return given().contentType(ContentType.JSON)
            .body("{\"answers\":[{\"questionId\":\"q-" + k + "\",\"value\":" + value.replace("#", "-" + k) + "}]}")
            .when().post(SURVEYS + "/" + id + "/responses").then();
    }

    private ValidatableResponse edit(String token, String value) {
        return given().contentType(ContentType.JSON)
            .body("{\"answers\":[{\"questionId\":\"q-" + k + "\",\"value\":" + value.replace("#", "-" + k) + "}]}")
            .when().put("/api/v1/public/responses/" + token).then();
    }

    private void expectCounts(int a, int b) {
        given().when().get(SURVEYS + "/" + id + "/results").then().statusCode(200)
            .body("data.questions[0].optionCounts.'a-" + k + "'", is(a))
            .body("data.questions[0].optionCounts.'b-" + k + "'", is(b));
    }

    private ValidatableResponse responses() {
        return given().when().get(SURVEYS + "/" + id + "/responses").then().statusCode(200);
    }

    private long used(String option) {
        return QuarkusTransaction.requiringNew().call(() -> ((QuestionOption) QuestionOption.findById(option + "-" + k)).used);
    }

    @Test
    void singleChoiceAnswersStillCountAndScoreAsMultipleChoice() {
        save(true, "multiple-choice", key("a"));
        submit("\"a#\"").statusCode(201).body("data.score", is(2));
        save(true, "checkboxes", key("a"));
        expectCounts(1, 0);
        responses().body("data[0].score", is(2)).body("data[0].answers[0].value", is("a-" + k));
        submit("\"a#\"").statusCode(201).body("data.score", is(2))
            .body("data.answers[0].value", is(java.util.List.of("a-" + k)));
        submit("\"x#\"").statusCode(400);
        submit("[\"a#\"]").statusCode(201);
        expectCounts(3, 0);
    }

    @Test
    void multipleChoiceAnswersStillCountAndScoreAsSingleChoice() {
        save(true, "checkboxes", key("a", "b"));
        submit("[\"a#\"]").statusCode(201).body("data.score", is(0));
        save(true, "dropdown", key("a"));
        expectCounts(1, 0);
        responses().body("data[0].score", is(2));
        submit("[\"a#\"]").statusCode(201).body("data.answers[0].value", is("a-" + k));
        submit("[\"a#\",\"b#\"]").statusCode(400);
    }

    @Test
    void resubmittingTheSameChoiceAfterASwitchKeepsItsGrade() {
        save(true, "multiple-choice", key("a"));
        String token = submit("\"b#\"").statusCode(201).extract().path("data.editToken");
        String response = responses().extract().path("data[0].id");
        given().contentType(ContentType.JSON)
            .body("{\"grades\":[{\"questionId\":\"q-" + k + "\",\"points\":1}]}")
            .when().put(SURVEYS + "/" + id + "/responses/" + response + "/grades").then().statusCode(200);
        save(true, "checkboxes", key("a"));
        edit(token, "[\"b#\"]").statusCode(200);
        responses().body("data[0].answers[0].awardedPoints", is(1)).body("data[0].score", is(1));
    }

    @Test
    void severalPicksCountButAreNeverCorrectForASingleChoice() {
        save(true, "checkboxes", key("a", "b"));
        submit("[\"a#\",\"b#\"]").statusCode(201).body("data.score", is(2));
        save(true, "multiple-choice", key("a"));
        expectCounts(1, 1);
        responses().body("data[0].score", is(0));
    }

    @Test
    void severalPicksWithOptionPointsEarnAtMostTheQuestionsPoints() {
        String points = ",\"points\":1,\"settings\":{\"optionPoints\":{\"a-" + k + "\":1,\"b-" + k + "\":3}}" + options(null);
        save(true, "checkboxes", points + ",\"correctAnswers\":[\"a-" + k + "\",\"b-" + k + "\"]");
        submit("[\"a#\",\"b#\"]").statusCode(201).body("data.score", is(4));
        save(true, "multiple-choice", points + ",\"correctAnswers\":[\"b-" + k + "\"]");
        responses().body("data[0].score", is(3));
    }

    @Test
    void switchingBetweenShortAndLongAnswersKeepsTextAndMovesToHandGrading() {
        save(true, "short-answer", ",\"points\":2,\"correctAnswers\":[\"Paris\"]");
        submit("\"Paris\"").statusCode(201).body("data.score", is(2));
        save(true, "long-answer", ",\"points\":2");
        responses().body("data[0].score", is(0)).body("data[0].gradingPending", is(true));
        String response = responses().extract().path("data[0].id");
        given().contentType(ContentType.JSON)
            .body("{\"grades\":[{\"questionId\":\"q-" + k + "\",\"points\":1}]}")
            .when().put(SURVEYS + "/" + id + "/responses/" + response + "/grades").then().statusCode(200);
        save(true, "short-answer", ",\"points\":2,\"settings\":{\"manualGrading\":true}");
        responses().body("data[0].score", is(1)).body("data[0].gradingPending", nullValue())
            .body("data[0].answers[0].value", is("Paris"));
    }

    @Test
    void switchingToMultipleChoiceAndBackCountsEveryStoredPick() {
        save(false, "multiple-choice", options(2));
        String token = submit("\"a#\"").statusCode(201).extract().path("data.editToken");
        save(false, "checkboxes", options(null));
        edit(token, "[\"a#\",\"b#\"]").statusCode(200);
        submit("[\"a#\"]").statusCode(201);
        String first = responses().extract().path("data.find { it.answers[0].value.size() == 2 }.id");
        save(false, "multiple-choice", options(2));
        Assertions.assertEquals(2, used("a"));
        Assertions.assertEquals(1, used("b"));
        submit("\"a#\"").statusCode(409);
        given().when().delete(SURVEYS + "/" + id + "/responses/" + first).then().statusCode(200);
        Assertions.assertEquals(1, used("a"));
        Assertions.assertEquals(0, used("b"));
        submit("\"a#\"").statusCode(201);
        submit("\"a#\"").statusCode(409);
    }

    @Test
    void previewAnswersNeverTakeOrFreeASeat() {
        save(false, "multiple-choice", options(null));
        submit("\"a#\"").statusCode(201);
        given().contentType(ContentType.JSON)
            .body("{\"preview\":true,\"answers\":[{\"questionId\":\"q-" + k + "\",\"value\":\"a-" + k + "\"}]}")
            .when().post(SURVEYS + "/" + id + "/responses").then().statusCode(201);
        String preview = given().when().get(SURVEYS + "/" + id + "/responses?preview=true").then().statusCode(200)
            .extract().path("data[0].id");
        save(false, "multiple-choice", options(2));
        Assertions.assertEquals(1, used("a"));
        given().when().delete(SURVEYS + "/" + id + "/responses/" + preview).then().statusCode(200);
        Assertions.assertEquals(1, used("a"));
    }

    @Test
    void respondentsKeepTheirPickWhenALimitIsSetBelowTheCurrentCount() {
        save(false, "multiple-choice", options(null));
        String token = submit("\"a#\"").statusCode(201).extract().path("data.editToken");
        submit("\"a#\"").statusCode(201);
        save(false, "multiple-choice", options(1));
        edit(token, "\"a#\"").statusCode(200);
        Assertions.assertEquals(2, used("a"));
        edit(token, "\"b#\"").statusCode(200);
        Assertions.assertEquals(1, used("a"));
        Assertions.assertEquals(1, used("b"));
        edit(token, "\"a#\"").statusCode(409);
        Assertions.assertEquals(1, used("b"));
    }

    @Test
    void parallelEditsOfOneResponseTakeOneSeat() throws Exception {
        save(false, "multiple-choice", options(8));
        String token = submit("null").statusCode(201).extract().path("data.editToken");
        try (var pool = Executors.newFixedThreadPool(8)) {
            var edits = pool.invokeAll(Collections.<Callable<Integer>>nCopies(8,
                () -> edit(token, "\"b#\"").extract().statusCode()));
            for (var status : edits) Assertions.assertEquals(200, status.get());
        }
        Assertions.assertEquals(1, used("b"));
        edit(token, "null").statusCode(200);
        Assertions.assertEquals(0, used("b"));
    }

    @Test
    void answersToOtherQuestionsTakeNoSeat() {
        String cloud = "},{\"id\":\"w-" + k + "\",\"type\":\"wordcloud\",\"title\":\"W\",\"required\":false,\"order\":1";
        save(false, "multiple-choice", options(1) + cloud);
        given().contentType(ContentType.JSON)
            .body("{\"answers\":[{\"questionId\":\"w-" + k + "\",\"value\":[\"a-" + k + "\",\"b-" + k + "\"]}]}")
            .when().post(SURVEYS + "/" + id + "/responses").then().statusCode(201);
        Assertions.assertEquals(0, used("a"));
        submit("\"a#\"").statusCode(201);
    }

    @Test
    void anEmptyMultipleChoiceAnswerIsNoAnswerForASingleChoice() {
        save(false, "dropdown", options(null));
        submit("[]").statusCode(201);
        expectCounts(0, 0);
    }

    @Test
    void aSeatFreedWhileTheQuestionIsMultipleChoiceIsAvailableAgainAfterSwitchingBack() {
        save(false, "multiple-choice", options(1));
        submit("\"a#\"").statusCode(201);
        String response = responses().extract().path("data[0].id");
        save(false, "checkboxes", options(null));
        given().when().delete(SURVEYS + "/" + id + "/responses/" + response).then().statusCode(200);
        save(false, "multiple-choice", options(1));
        Assertions.assertEquals(0, used("a"));
        submit("\"a#\"").statusCode(201);
        submit("\"a#\"").statusCode(409);
    }
}

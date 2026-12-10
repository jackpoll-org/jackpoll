package org.acme.resource;

import static io.restassured.RestAssured.given;
import static org.hamcrest.CoreMatchers.containsString;
import static org.hamcrest.CoreMatchers.is;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;

import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.security.TestSecurity;
import io.restassured.http.ContentType;
import io.restassured.response.ValidatableResponse;
import org.junit.jupiter.api.Test;

@QuarkusTest
@TestSecurity(user = "owner-question-pools")
class QuestionPoolTest {

    private static final String SURVEYS = "/api/v1/surveys";

    private static String question(String id, int points, String sectionId) {
        return "{\"id\":\"" + id + "\",\"type\":\"short-answer\",\"title\":\"" + id + "\",\"required\":true,"
            + "\"order\":0,\"points\":" + points + ",\"correctAnswers\":[\"a\"]"
            + (sectionId == null ? "" : ",\"sectionId\":\"" + sectionId + "\"") + "}";
    }

    private static String create() {
        return given().contentType(ContentType.JSON).body("{\"title\":\"Pools\"}")
            .when().post(SURVEYS).then().statusCode(201).extract().path("data.id");
    }

    private static ValidatableResponse save(String id, String pool, String points) {
        var p = id.substring(0, 8);
        String[] values = points.split(",");
        return given().contentType(ContentType.JSON)
            .body("{\"title\":\"Pools\",\"status\":\"published\",\"settings\":{\"isQuiz\":true,"
                + "\"allowMultipleResponses\":true,\"allowEditResponses\":true,\"questionPools\":[" + pool + "]},"
                + "\"sections\":[{\"id\":\"s2-" + p + "\",\"order\":0}],"
                + "\"questions\":[" + question("a-" + p, Integer.parseInt(values[0]), null) + ","
                + question("b-" + p, Integer.parseInt(values[1]), null) + ","
                + question("c-" + p, Integer.parseInt(values[2]), null) + ","
                + question("d-" + p, Integer.parseInt(values[3]), null) + ","
                + question("e-" + p, 1, "s2-" + p) + "]}")
            .when().put(SURVEYS + "/" + id)
            .then();
    }

    private static String quiz() {
        String id = create();
        save(id, "{\"sectionId\":null,\"count\":2,\"points\":3}", "1,1,2,2").statusCode(200);
        return id;
    }

    private static String body(String id, String shown) {
        var p = id.substring(0, 8);
        var answers = new StringBuilder();
        for (var q : new String[] {"a", "b", "c", "d", "e"}) {
            if (answers.length() > 0) answers.append(',');
            answers.append("{\"questionId\":\"").append(q).append('-').append(p).append("\",\"value\":\"a\"}");
        }
        var ids = new StringBuilder();
        for (var q : shown.split(",")) {
            if (ids.length() > 0) ids.append(',');
            ids.append('"').append(q).append('-').append(p).append('"');
        }
        return "{\"answers\":[" + answers + "],\"shownQuestionIds\":[" + ids + "]}";
    }

    private static ValidatableResponse submit(String id, String shown) {
        return given().contentType(ContentType.JSON).body(body(id, shown))
            .when().post(SURVEYS + "/" + id + "/responses")
            .then();
    }

    @Test
    void scoresOnlyTheDrawnQuestionsAgainstTheSameMaximum() {
        var id = quiz();
        var p = id.substring(0, 8);
        submit(id, "a,c,e").statusCode(201)
            .body("data.score", is(4))
            .body("data.maxScore", is(4))
            .body("data.answers", hasSize(3))
            .body("data.drawnQuestionIds", containsInAnyOrder("a-" + p, "c-" + p));
    }

    @Test
    void editingKeepsTheFirstDraw() {
        var id = quiz();
        var p = id.substring(0, 8);
        String token = submit(id, "a,c,e").statusCode(201).extract().path("data.editToken");
        given().contentType(ContentType.JSON).body(body(id, "b,d,e"))
            .when().put("/api/v1/public/responses/" + token)
            .then().statusCode(200)
            .body("data.drawnQuestionIds", containsInAnyOrder("a-" + p, "c-" + p))
            .body("data.answers.questionId", containsInAnyOrder("a-" + p, "c-" + p, "e-" + p));
    }

    @Test
    void rejectsADrawThatMissesThePoints() {
        var id = quiz();
        submit(id, "a,b,e").statusCode(400);
        submit(id, "a,c,d,e").statusCode(400);
    }

    @Test
    void sendsEachPoolsQuestionPointsToRespondents() {
        var id = quiz();
        var p = id.substring(0, 8);
        given().when().get("/api/v1/public/surveys/" + id).then().statusCode(200)
            .body("data.settings.questionPools[0].count", is(2))
            .body("data.settings.questionPools[0].questionPoints.'c-" + p + "'", is(2))
            .body("data.settings.questionPools[0].questionPoints.'e-" + p + "'", is((Object) null));
    }

    @Test
    void acceptsAPartialDrawWithoutShownQuestionIds() {
        var id = quiz();
        var p = id.substring(0, 8);
        given().contentType(ContentType.JSON)
            .body("{\"answers\":[{\"questionId\":\"c-" + p + "\",\"value\":\"a\"}]}")
            .when().post(SURVEYS + "/" + id + "/responses")
            .then().statusCode(201)
            .body("data.score", is(2))
            .body("data.maxScore", is(4));
    }

    @Test
    void refusesToChangeThePoolOnceThereAreResponses() {
        var id = quiz();
        submit(id, "a,c,e").statusCode(201);
        save(id, "{\"sectionId\":null,\"count\":3,\"points\":5}", "1,1,2,2").statusCode(422)
            .body(containsString("can't be changed"));
        save(id, "{\"sectionId\":null,\"count\":2,\"points\":3}", "1,1,2,2").statusCode(200);
    }

    @Test
    void publishNeedsADrawThatReachesThePoints() {
        save(create(), "{\"sectionId\":null,\"count\":2,\"points\":5}", "1,1,2,2").statusCode(422)
            .body(containsString("add up to 5 points"));
    }

    @Test
    void publishNeedsPointsWhenTheQuestionsDiffer() {
        save(create(), "{\"sectionId\":null,\"count\":2}", "1,1,2,2").statusCode(422)
            .body(containsString("different points"));
        save(create(), "{\"sectionId\":null,\"count\":2}", "2,2,2,2").statusCode(200);
    }
}

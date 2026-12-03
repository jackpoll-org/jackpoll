package org.acme.resource;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import io.quarkus.mailer.MockMailbox;
import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.security.TestSecurity;
import io.restassured.http.ContentType;
import jakarta.inject.Inject;

/**
 * Live quiz sessions: every "start game" opens a session, live answers are
 * tagged with the session running when they arrive, and results/responses can
 * be narrowed to one session — so a restarted quiz no longer shows the
 * previous game's players and scores.
 */
@QuarkusTest
class LiveSessionTest {

    private static final String SURVEYS = "/api/v1/surveys";

    @Inject
    MockMailbox mailbox;

    private String[] createQuiz(boolean liveMode) {
        String id = given().contentType(ContentType.JSON)
            .body("{\"title\":\"Quiz\"}")
            .when().post(SURVEYS)
            .then().statusCode(201).extract().path("data.id");
        String qId = given().contentType(ContentType.JSON)
            .body("""
                {
                  "title": "Quiz", "status": "published",
                  "settings": {"isQuiz": true, "liveMode": %s, "allowMultipleResponses": true},
                  "questions": [{"type":"short-answer","title":"Q","required":false,"order":0}]
                }
                """.formatted(liveMode))
            .when().put(SURVEYS + "/" + id)
            .then().statusCode(200).extract().path("data.questions[0].id");
        return new String[] {id, qId};
    }

    private String startSession(String surveyId) {
        String sessionId = startSessionWithoutShowing(surveyId);
        given().contentType(ContentType.JSON)
            .body("{\"index\":0,\"phase\":\"question\"}")
            .when().post(SURVEYS + "/" + surveyId + "/live/state")
            .then().statusCode(200);
        return sessionId;
    }

    private String startSessionWithoutShowing(String surveyId) {
        return given().when().post(SURVEYS + "/" + surveyId + "/live/sessions")
            .then().statusCode(200)
            .body("data.startedAt", notNullValue())
            .extract().path("data.id");
    }

    private void answer(String[] quiz, String name) {
        answer(quiz, name, name);
    }

    private void answer(String[] quiz, String name, String clientId) {
        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"" + name + "\",\"clientId\":\"" + clientId
                + "\",\"answers\":[{\"questionId\":\"" + quiz[1] + "\",\"value\":\"x\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(201);
    }

    @Test
    @TestSecurity(user = "owner-sessions")
    void resultsAndResponsesCanBeNarrowedToOneSession() {
        var quiz = createQuiz(true);

        String first = startSession(quiz[0]);
        answer(quiz, "Ada");
        answer(quiz, "Bob");

        String second = startSession(quiz[0]);
        answer(quiz, "Cy");

        given().when().get(SURVEYS + "/" + quiz[0] + "/results?session=" + second)
            .then().statusCode(200).body("data.totalResponses", equalTo(1));
        given().when().get(SURVEYS + "/" + quiz[0] + "/results?session=" + first)
            .then().statusCode(200).body("data.totalResponses", equalTo(2));
        given().when().get(SURVEYS + "/" + quiz[0] + "/results")
            .then().statusCode(200).body("data.totalResponses", equalTo(3));

        given().when().get(SURVEYS + "/" + quiz[0] + "/responses?session=" + second)
            .then().statusCode(200)
            .body("data", hasSize(1))
            .body("data[0].respondentName", equalTo("Cy"));
    }

    @Test
    @TestSecurity(user = "owner-session-list")
    void listsSessionsNewestFirstWithPlayersAndAnswers() {
        var quiz = createQuiz(true);

        String first = startSession(quiz[0]);
        answer(quiz, "Ada");
        answer(quiz, "Ada", "Ada-tablet");
        answer(quiz, "Bob");
        String second = startSession(quiz[0]);

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/sessions")
            .then().statusCode(200)
            .body("data", hasSize(2))
            .body("data[0].id", equalTo(second))
            .body("data[0].responses", equalTo(0))
            .body("data[1].id", equalTo(first))
            .body("data[1].players", equalTo(2))
            .body("data[1].responses", equalTo(3));
    }

    @Test
    @TestSecurity(user = "owner-not-live")
    void answersOutsideLiveModeBelongToNoSession() {
        var quiz = createQuiz(false);
        startSession(quiz[0]);
        answer(quiz, "Ada");

        given().when().get(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(200).body("data[0].sessionId", nullValue());
    }

    @Test
    @TestSecurity(user = "owner-clear-sessions")
    void clearingResponsesAlsoClearsTheSessions() {
        var quiz = createQuiz(true);
        startSession(quiz[0]);
        answer(quiz, "Ada");

        given().when().delete(SURVEYS + "/" + quiz[0] + "/responses").then().statusCode(200);

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/sessions")
            .then().statusCode(200).body("data", hasSize(0));
    }

    /** A live quiz with one multiple-choice question worth 100 points; returns
     *  [surveyId, questionId, correctOptionId, wrongOptionId]. */
    private String[] createScoredQuiz() {
        return createScoredQuiz("");
    }

    private String[] createScoredQuiz(String extraSettings) {
        String id = given().contentType(ContentType.JSON)
            .body("{\"title\":\"Scored\"}")
            .when().post(SURVEYS)
            .then().statusCode(201).extract().path("data.id");
        String p = id.substring(0, 8);
        given().contentType(ContentType.JSON)
            .body("""
                {
                  "title": "Scored", "status": "published",
                  "settings": {"isQuiz": true, "liveMode": true, "allowMultipleResponses": true%2$s},
                  "questions": [{"id":"q-%1$s","type":"multiple-choice","title":"Q","required":false,
                    "order":0,"points":100,"correctAnswers":["ok-%1$s"],
                    "options":[{"id":"ok-%1$s","label":"Right"},{"id":"no-%1$s","label":"Wrong"}]}]
                }
                """.formatted(p, extraSettings))
            .when().put(SURVEYS + "/" + id)
            .then().statusCode(200);
        return new String[] {id, "q-" + p, "ok-" + p, "no-" + p};
    }

    private int pick(String[] quiz, String name, String optionId) {
        return given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"" + name + "\",\"clientId\":\"" + name
                + "\",\"answers\":[{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + optionId + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().extract().statusCode();
    }

    @Test
    @TestSecurity(user = "owner-leaderboard")
    void leaderboardRanksOnlyTheCurrentSession() {
        var quiz = createScoredQuiz();

        startSession(quiz[0]);
        assertEquals(201, pick(quiz, "OldChamp", quiz[2]));

        startSession(quiz[0]);
        assertEquals(201, pick(quiz, "Ada", quiz[2]));
        assertEquals(400, pick(quiz, "Ada", quiz[2]));
        assertEquals(201, pick(quiz, "Bob", quiz[3]));
        assertEquals(201, pick(quiz, "Cy", quiz[2]));
        show(quiz, "reveal");

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200)
            .body("data", hasSize(3))
            .body("data[0].name", equalTo("Ada"))
            .body("data[0].score", equalTo(100))
            .body("data[1].name", equalTo("Cy"))
            .body("data[2].name", equalTo("Bob"))
            .body("data[2].score", equalTo(0));

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard?limit=1")
            .then().statusCode(200).body("data", hasSize(1));
    }

    /** Players see the final leaderboard on their phones without an account. */
    @Test
    void leaderboardIsReadableWithoutSignIn() {
        given().when().get(SURVEYS + "/unknown/live/leaderboard")
            .then().statusCode(200).body("data", hasSize(0));
    }

    @Test
    void startingASessionRequiresSignIn() {
        given().when().post(SURVEYS + "/x/live/sessions").then().statusCode(401);
    }

    @Test
    @TestSecurity(user = "stranger")
    void cannotStartASessionOnSomeoneElsesSurvey() {
        given().when().post(SURVEYS + "/not-mine/live/sessions").then().statusCode(404);
        given().when().get(SURVEYS + "/not-mine/live/sessions").then().statusCode(404);
    }

    @Test
    @TestSecurity(user = "owner-speed")
    void speedBonusIgnoresTheClientsOwnTiming() {
        var quiz = createScoredQuiz(", \"liveQuestionSeconds\": 20");
        startSession(quiz[0]);

        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Slow\",\"clientId\":\"slow\",\"durationMs\":60000,"
                + "\"answers\":[{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + quiz[2] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(201);

        show(quiz, "reveal");
        assertTrue(liveScore(quiz, "slow") > 90);
    }

    @Test
    @TestSecurity(user = "owner-noclient")
    void liveAnswersNeedAPlayerId() {
        var quiz = createScoredQuiz();
        startSession(quiz[0]);

        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Anon\",\"answers\":[{\"questionId\":\"" + quiz[1]
                + "\",\"value\":\"" + quiz[2] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(400);
    }

    private Integer liveScore(String[] quiz, String player) {
        return given().contentType(ContentType.JSON)
            .body("{\"clientId\":\"" + player + "\"}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses/live-score")
            .then().statusCode(200).extract().path("data.score");
    }

    private Integer liveScore(String[] quiz, String player, String questionId) {
        return given().contentType(ContentType.JSON)
            .body("{\"clientId\":\"" + player + "\",\"questionId\":\"" + questionId + "\"}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses/live-score")
            .then().statusCode(200).extract().path("data.score");
    }

    private void show(String[] quiz, String phase) {
        show(quiz, 0, phase);
    }

    private void show(String[] quiz, int index, String phase) {
        given().contentType(ContentType.JSON)
            .body("{\"index\":" + index + ",\"phase\":\"" + phase + "\"}")
            .when().post(SURVEYS + "/" + quiz[0] + "/live/state")
            .then().statusCode(200);
    }

    private String[] createPagedQuiz() {
        return createPagedQuiz("");
    }

    private String[] createPagedQuiz(String extraSettings) {
        String id = given().contentType(ContentType.JSON)
            .body("{\"title\":\"Paged\"}")
            .when().post(SURVEYS)
            .then().statusCode(201).extract().path("data.id");
        String p = id.substring(0, 8);
        savePagedQuiz(id, p, "p1", "p2", extraSettings);
        return new String[] {id, "late-" + p, "early-" + p, p};
    }

    private void savePagedQuiz(String id, String p, String firstPage, String secondPage) {
        savePagedQuiz(id, p, firstPage, secondPage, "");
    }

    private void savePagedQuiz(String id, String p, String firstPage, String secondPage, String extraSettings) {
        given().contentType(ContentType.JSON)
            .body("""
                {
                  "title": "Paged", "status": "published",
                  "settings": {"isQuiz": true, "liveMode": true, "allowMultipleResponses": true%4$s},
                  "sections": [{"id":"%2$s-%1$s","title":"First","order":0},{"id":"%3$s-%1$s","title":"Second","order":1}],
                  "questions": [
                    {"id":"late-%1$s","type":"multiple-choice","title":"Late","required":false,"order":0,
                     "sectionId":"p2-%1$s","points":100,"correctAnswers":["ok-late-%1$s"],
                     "options":[{"id":"ok-late-%1$s","label":"Right"},{"id":"no-late-%1$s","label":"Wrong"}]},
                    {"id":"early-%1$s","type":"multiple-choice","title":"Early","required":false,"order":1,
                     "sectionId":"p1-%1$s","points":100,"correctAnswers":["ok-early-%1$s"],
                     "options":[{"id":"ok-early-%1$s","label":"Right"},{"id":"no-early-%1$s","label":"Wrong"}]}
                  ]
                }
                """.formatted(p, firstPage, secondPage, extraSettings))
            .when().put(SURVEYS + "/" + id)
            .then().statusCode(200);
    }

    private int pickOn(String surveyId, String questionId, String player, String optionId) {
        return given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"" + player + "\",\"clientId\":\"" + player
                + "\",\"answers\":[{\"questionId\":\"" + questionId + "\",\"value\":\"" + optionId + "\"}]}")
            .when().post(SURVEYS + "/" + surveyId + "/responses")
            .then().extract().statusCode();
    }

    @Test
    @TestSecurity(user = "owner-page-order")
    void theLiveIndexFollowsThePageOrder() {
        var quiz = createPagedQuiz();
        String survey = quiz[0];
        String late = quiz[1];
        String early = quiz[2];
        String p = quiz[3];
        startSession(survey);

        assertEquals(400, pickOn(survey, late, "Ada", "ok-late-" + p));
        assertEquals(201, pickOn(survey, early, "Ada", "no-early-" + p));
        show(new String[] {survey}, 0, "reveal");
        assertEquals(0, (int) liveScore(new String[] {survey}, "Ada"));
        assertEquals(null, liveScore(new String[] {survey}, "Ada", late));

        show(new String[] {survey}, 1, "question");
        assertEquals(201, pickOn(survey, late, "Ada", "ok-late-" + p));
        given().when().get(SURVEYS + "/" + survey + "/live/leaderboard")
            .then().statusCode(200)
            .body("data", hasSize(1))
            .body("data[0].score", equalTo(0));

        show(new String[] {survey}, 1, "reveal");
        assertEquals(100, (int) liveScore(new String[] {survey}, "Ada"));
        given().when().get(SURVEYS + "/" + survey + "/live/leaderboard")
            .then().statusCode(200)
            .body("data[0].score", equalTo(100));
    }

    @Test
    @TestSecurity(user = "owner-page-edit")
    void theLeaderboardFollowsPagesMovedDuringASession() {
        var quiz = createPagedQuiz();
        String survey = quiz[0];
        String p = quiz[3];
        startSession(survey);
        assertEquals(201, pickOn(survey, quiz[2], "Ada", "ok-early-" + p));
        show(new String[] {survey}, 0, "reveal");
        given().when().get(SURVEYS + "/" + survey + "/live/leaderboard")
            .then().statusCode(200)
            .body("data[0].score", equalTo(100));

        savePagedQuiz(survey, p, "p2", "p1");
        given().when().get(SURVEYS + "/" + survey + "/live/leaderboard")
            .then().statusCode(200)
            .body("data", hasSize(0));
    }

    @Test
    @TestSecurity(user = "owner-timing")
    void answersAreOnlyTakenWhileTheQuestionIsShown() {
        var quiz = createScoredQuiz(", \"liveQuestionSeconds\": 20");
        startSession(quiz[0]);

        show(quiz, "question");
        assertEquals(201, pick(quiz, "quick", quiz[2]));
        show(quiz, "reveal");
        assertTrue(liveScore(quiz, "quick") > 90);
        assertEquals(400, pick(quiz, "late", quiz[2]));
    }

    @Test
    @TestSecurity(user = "owner-hidden-score")
    void playersOnlyLearnTheirScoreAfterTheReveal() {
        var quiz = createScoredQuiz(",\"outcomes\":[{\"id\":\"any\",\"title\":\"Any\"}]");
        startSession(quiz[0]);
        show(quiz, "question");

        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Ada\",\"clientId\":\"ada\","
                + "\"answers\":[{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + quiz[2] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(201)
            .body("data.score", nullValue())
            .body("data.maxScore", nullValue())
            .body("data.passed", nullValue())
            .body("data.outcomeId", nullValue());
        assertEquals(null, liveScore(quiz, "ada"));

        show(quiz, "reveal");
        assertEquals(100, (int) liveScore(quiz, "ada"));
        assertEquals(null, liveScore(quiz, "nobody"));
    }

    @Test
    @TestSecurity(user = "owner-late-score")
    void aPlayerFetchesAnEarlierScoreOnceTheQuestionIsClosedEvenWithoutAReveal() {
        var quiz = createScoredQuiz();
        startSession(quiz[0]);
        show(quiz, "question");
        assertEquals(201, pick(quiz, "Lin", quiz[2]));

        assertEquals(null, liveScore(quiz, "Lin", quiz[1]));
        show(quiz, "countdown");
        assertEquals(null, liveScore(quiz, "Lin", quiz[1]));

        show(quiz, 1, "question");
        assertEquals(100, (int) liveScore(quiz, "Lin", quiz[1]));
        assertEquals(null, liveScore(quiz, "Lin"));
    }

    @Test
    @TestSecurity(user = "owner-live-receipt")
    void liveReceiptsNeverCarryTheScore() {
        var quiz = createScoredQuiz(
            ", \"respondentReceipts\": true, \"studentResults\": true, \"resultsReleased\": true");
        startSession(quiz[0]);
        show(quiz, "question");
        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Rex\",\"clientId\":\"rex\",\"respondentEmail\":\"rex-live@test.local\","
                + "\"answers\":[{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + quiz[2] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(201);

        var receipts = mailbox.getMessagesSentTo("rex-live@test.local");
        assertEquals(1, receipts.size());
        assertFalse(receipts.get(0).getHtml().contains("Your score"));
    }

    @Test
    @TestSecurity(user = "owner-leaderboard-hidden")
    void leaderboardHoldsBackTheOpenQuestionUntilTheReveal() {
        var quiz = createScoredQuiz();
        startSession(quiz[0]);
        show(quiz, "question");
        assertEquals(201, pick(quiz, "Grace", quiz[2]));

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200).body("data", hasSize(0));

        show(quiz, "reveal");
        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200)
            .body("data[0].name", equalTo("Grace"))
            .body("data[0].score", equalTo(100));
    }

    @Test
    @TestSecurity(user = "owner-once-per-browser")
    void livePlayersAreNotBlockedByOneResponsePerBrowser() {
        var quiz = createScoredQuiz(", \"onePerBrowser\": true");
        startSession(quiz[0]);
        assertEquals(201, pick(quiz, "Repeat", quiz[2]));
        startSession(quiz[0]);
        assertEquals(201, pick(quiz, "Repeat", quiz[2]));
    }

    private String[] createTwoQuestionQuiz() {
        return createTwoQuestionQuiz("");
    }

    private String[] createTwoQuestionQuiz(String extraSettings) {
        String id = given().contentType(ContentType.JSON)
            .body("{\"title\":\"Two\"}")
            .when().post(SURVEYS)
            .then().statusCode(201).extract().path("data.id");
        String p = id.substring(0, 8);
        given().contentType(ContentType.JSON)
            .body("""
                {
                  "title": "Two", "status": "published",
                  "settings": {"isQuiz": true, "liveMode": true, "allowMultipleResponses": true%2$s},
                  "questions": [
                    {"id":"a-%1$s","type":"multiple-choice","title":"A","required":false,
                      "order":0,"points":100,"correctAnswers":["a1-%1$s"],
                      "options":[{"id":"a1-%1$s","label":"Right"},{"id":"a2-%1$s","label":"Wrong"}]},
                    {"id":"b-%1$s","type":"multiple-choice","title":"B","required":false,
                      "order":1,"points":100,"correctAnswers":["b1-%1$s"],
                      "options":[{"id":"b1-%1$s","label":"Right"},{"id":"b2-%1$s","label":"Wrong"}]}
                  ]
                }
                """.formatted(p, extraSettings))
            .when().put(SURVEYS + "/" + id)
            .then().statusCode(200);
        return new String[] {id, "a-" + p, "a1-" + p, "b-" + p, "b1-" + p};
    }

    private int submitBoth(String[] quiz, String player) {
        return given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"" + player + "\",\"clientId\":\"" + player + "\",\"answers\":["
                + "{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + quiz[2] + "\"},"
                + "{\"questionId\":\"" + quiz[3] + "\",\"value\":\"" + quiz[4] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().extract().statusCode();
    }

    @Test
    @TestSecurity(user = "owner-unshown")
    void livePlayersCannotAnswerBeforeAQuestionIsShown() {
        var quiz = createTwoQuestionQuiz();
        startSessionWithoutShowing(quiz[0]);

        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Eve\",\"clientId\":\"eve\",\"answers\":["
                + "{\"questionId\":\"" + quiz[1] + "\",\"value\":\"" + quiz[2] + "\"},"
                + "{\"questionId\":\"" + quiz[3] + "\",\"value\":\"" + quiz[4] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(400)
            .body("error", equalTo("This question is not open yet."));
    }

    @Test
    @TestSecurity(user = "owner-one-answer")
    void aLiveResponseOnlyKeepsTheShownQuestionsAnswer() {
        var quiz = createTwoQuestionQuiz();
        startSession(quiz[0]);
        assertEquals(201, submitBoth(quiz, "Eve"));
        show(quiz, "reveal");

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200)
            .body("data[0].name", equalTo("Eve"))
            .body("data[0].score", equalTo(100));
    }

    @Test
    @TestSecurity(user = "owner-future-answers")
    void leaderboardIgnoresAnswersToQuestionsNotYetShown() {
        var quiz = createTwoQuestionQuiz();
        startSession(quiz[0]);
        show(quiz, 1, "question");
        given().contentType(ContentType.JSON)
            .body("{\"respondentName\":\"Mo\",\"clientId\":\"mo\",\"answers\":["
                + "{\"questionId\":\"" + quiz[3] + "\",\"value\":\"" + quiz[4] + "\"}]}")
            .when().post(SURVEYS + "/" + quiz[0] + "/responses")
            .then().statusCode(201);
        show(quiz, 0, "reveal");

        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200).body("data", hasSize(0));

        show(quiz, 1, "reveal");
        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200).body("data[0].name", equalTo("Mo"));
    }

    @Test
    @TestSecurity(user = "owner-live-page")
    void aLivePageTakesEveryAnswerOnItAndScoresThemTogether() {
        var quiz = createTwoQuestionQuiz(", \"livePages\": true");
        startSession(quiz[0]);
        assertEquals(201, submitBoth(quiz, "Eve"));
        assertEquals(null, liveScore(quiz, "Eve", quiz[3]));
        show(quiz, "reveal");

        assertEquals(200, (int) liveScore(quiz, "Eve"));
        assertEquals(200, (int) liveScore(quiz, "Eve", quiz[1]));
        assertEquals(200, (int) liveScore(quiz, "Eve", quiz[3]));
        given().when().get(SURVEYS + "/" + quiz[0] + "/live/leaderboard")
            .then().statusCode(200)
            .body("data[0].name", equalTo("Eve"))
            .body("data[0].score", equalTo(200));
    }

    @Test
    @TestSecurity(user = "owner-live-page-order")
    void liveIndexesCountPagesWhenLivePagesIsOn() {
        var quiz = createPagedQuiz(", \"livePages\": true");
        String survey = quiz[0];
        String p = quiz[3];
        startSession(survey);

        assertEquals(400, pickOn(survey, quiz[1], "Ada", "ok-late-" + p));
        show(new String[] {survey}, 1, "question");
        assertEquals(201, pickOn(survey, quiz[1], "Ada", "ok-late-" + p));
        assertEquals(null, liveScore(new String[] {survey}, "Ada", quiz[1]));
        show(new String[] {survey}, 1, "reveal");
        assertEquals(100, (int) liveScore(new String[] {survey}, "Ada", quiz[1]));
    }

    @Test
    @TestSecurity(user = "owner-live-page-twice")
    void aPlayerAnswersALivePageOnlyOnce() {
        var quiz = createTwoQuestionQuiz(", \"livePages\": true");
        startSession(quiz[0]);
        assertEquals(201, pickOn(quiz[0], quiz[1], "Eve", quiz[2]));
        assertEquals(400, pickOn(quiz[0], quiz[3], "Eve", quiz[4]));
    }
}

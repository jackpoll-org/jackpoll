package org.acme.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;

import org.acme.entity.Question;
import org.acme.entity.QuestionPool;
import org.acme.entity.QuestionType;
import org.acme.entity.Survey;
import org.acme.entity.SurveySettings;
import org.junit.jupiter.api.Test;

class QuestionPoolsTest {

    private static Question question(String id, int points, QuestionType type, Map<String, Object> settings) {
        var q = new Question();
        q.id = id;
        q.type = type;
        q.points = points;
        q.correctAnswers = List.of("a");
        q.settings = settings;
        return q;
    }

    private static Survey survey(int count, Integer target, Question... questions) {
        var s = new Survey();
        s.settings = SurveySettings.defaults();
        s.settings.isQuiz = true;
        var pool = new QuestionPool();
        pool.count = count;
        pool.points = target;
        s.settings.questionPools = List.of(pool);
        s.questions.addAll(List.of(questions));
        return s;
    }

    private static Question q(String id, int points) {
        return question(id, points, QuestionType.SHORT_ANSWER, null);
    }

    @Test
    void findsADrawThatReachesTheTargetAcrossWordBoundaries() {
        var reachable = survey(2, 130, q("a", 1), q("b", 129), q("c", 70), q("d", 3));
        assertTrue(QuestionPools.hasDraw(reachable, QuestionPools.active(reachable).get(0)));
        var unreachable = survey(2, 131, q("a", 1), q("b", 129), q("c", 70), q("d", 3));
        assertFalse(QuestionPools.hasDraw(unreachable, QuestionPools.active(unreachable).get(0)));
    }

    @Test
    void refusesToCheckTargetsThatNeedTooMuchWork() {
        var big = survey(5, 1_000_000, q("a", 1), q("b", 2), q("c", 999_997), q("d", 5), q("e", 7), q("f", 11),
            q("g", 13), q("h", 17), q("i", 19), q("j", 23));
        assertFalse(QuestionPools.checkable(big));
        var scaled = survey(2, 3000, q("a", 1000), q("b", 2000), q("c", 2000));
        assertTrue(QuestionPools.checkable(scaled));
    }

    @Test
    void leavesWordcloudsAndConditionalQuestionsOutOfThePool() {
        var logic = Map.<String, Object>of("logic", Map.of("match", "all", "conditions", List.of()));
        var s = survey(1, null, q("a", 1), q("b", 1),
            question("cloud", 1, QuestionType.WORDCLOUD, null), question("cond", 1, QuestionType.SHORT_ANSWER, logic));
        assertEquals(List.of("a", "b"), QuestionPools.active(s).get(0).candidates().stream().map(x -> x.id).toList());
    }
}

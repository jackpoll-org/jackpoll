package org.acme.service;

import java.util.List;
import java.util.Objects;

import org.acme.entity.Question;
import org.acme.entity.QuestionType;

final class ChoiceAnswers {

    private ChoiceAnswers() {}

    static List<String> optionIds(Object value) {
        if (value instanceof String s) return s.isBlank() ? List.of() : List.of(s);
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Objects::nonNull).map(String::valueOf).toList();
    }

    static Object fit(Question q, Object value) {
        if (!q.type.isChoice()) return value;
        if (q.type == QuestionType.CHECKBOXES) return value instanceof String ? optionIds(value) : value;
        if (!(value instanceof List<?> list) || list.size() > 1) return value;
        return list.isEmpty() ? null : list.get(0);
    }

    static boolean same(Object before, Object after) {
        return Objects.equals(before, after)
            || !optionIds(before).isEmpty() && optionIds(before).equals(optionIds(after));
    }
}

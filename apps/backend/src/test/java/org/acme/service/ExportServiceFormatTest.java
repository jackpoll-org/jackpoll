package org.acme.service;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.ArrayList;
import java.util.Map;

import org.acme.entity.Question;
import org.junit.jupiter.api.Test;

class ExportServiceFormatTest {

    @Test
    void ratingGridCellsKeepTheirRatings() {
        var question = new Question();
        question.options = new ArrayList<>();
        assertEquals("speed: 4", new ExportService().formatAnswer(question, Map.of("speed", 4)));
    }
}

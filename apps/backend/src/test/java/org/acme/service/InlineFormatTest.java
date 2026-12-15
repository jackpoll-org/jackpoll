package org.acme.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

import com.fasterxml.jackson.databind.ObjectMapper;

class InlineFormatTest {

    private static final Path FIXTURE =
        Path.of("../frontend/app/lib/survey/__tests__/fixtures/inline-format.json");

    @TestFactory
    List<DynamicTest> matchesTheSharedInlineFormatFixture() throws Exception {
        var tests = new ArrayList<DynamicTest>();
        new ObjectMapper().readTree(FIXTURE.toFile()).forEach(c -> tests.add(DynamicTest.dynamicTest(
            "reads " + c.get(0), () -> assertEquals(c.get(1).asText(), InlineFormat.strip(c.get(0).asText())))));
        return tests;
    }

    @Test
    void keepsAMissingTitle() {
        assertNull(InlineFormat.strip(null));
    }

    @Test
    void leavesVeryLongTextsAsTheyAre() {
        var longest = "**a** ".repeat(1_666) + "bbbb";
        assertEquals("a ".repeat(1_666) + "bbbb", InlineFormat.strip(longest));
        assertEquals(longest + "b", InlineFormat.strip(longest + "b"));
    }

    @Test
    void staysFastOnHostileInput() {
        var inputs = List.of("*".repeat(10_000), "~".repeat(10_000), " *a".repeat(3_000), "*a ".repeat(3_000),
            " ~~a* *b".repeat(1_500), " ***a** b".repeat(1_500),
            "***a ".repeat(50_000) + "a** " + "a*** ".repeat(50_000), "**a ".repeat(50_000) + "a~~ ".repeat(50_000),
            "**a ~~a ".repeat(50_000) + "a** ".repeat(50_000));
        assertTimeoutPreemptively(Duration.ofSeconds(2), () -> inputs.forEach(InlineFormat::strip));
    }
}

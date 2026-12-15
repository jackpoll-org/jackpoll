package org.acme.service;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Pattern;

// Mirrors inline-format.ts; both run the cases in __tests__/fixtures/inline-format.json.
// Longer texts stay unformatted: translations and page texts have no length limit of their own.
final class InlineFormat {

    private static final int MAX_LENGTH = 10_000;
    private static final Pattern RUN = Pattern.compile("\\*+|~+");
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]");
    private static final Pattern SPACE = Pattern.compile("[\\t-\\r\\p{Z}]");

    private InlineFormat() {}

    private static final class Run {
        final int start;
        final int end;
        final char marker;
        int left;

        Run(int start, int end, char marker) {
            this.start = start;
            this.end = end;
            this.marker = marker;
            this.left = end - start;
        }
    }

    private record Pair(Run open, Run close) {}

    static String strip(String text) {
        if (text == null) return null;
        var runs = new ArrayList<Run>();
        for (var pair : pairs(text)) {
            runs.add(pair.open());
            runs.add(pair.close());
        }
        runs.sort(java.util.Comparator.comparingInt(r -> r.start));
        var plain = new StringBuilder();
        int from = 0;
        for (var run : runs) {
            if (run.start >= from) plain.append(text, from, run.start);
            from = run.end;
        }
        return plain.append(text, from, text.length()).toString();
    }

    private static List<Pair> pairs(String text) {
        if (text.length() > MAX_LENGTH) return List.of();
        var stars = new ArrayDeque<Run>();
        var tildes = new ArrayDeque<Run>();
        var pairs = new ArrayList<Pair>();
        var matcher = RUN.matcher(text);
        while (matcher.find()) {
            var run = new Run(matcher.start(), matcher.end(), text.charAt(matcher.start()));
            int length = run.left;
            if (run.marker == '*' ? length > 3 : length != 2) continue;
            var open = run.marker == '*' ? stars : tildes;
            var before = run.start > 0 ? text.substring(run.start - 1, run.start) : "";
            var after = run.end < text.length() ? text.substring(run.end, run.end + 1) : "";
            if (touches(before, "([{") && !WORD.matcher(after).matches()) {
                close(run, open, run.marker == '*' ? tildes : stars, pairs);
            }
            if (run.left == length && touches(after, ")]}") && !WORD.matcher(before).matches()) open.push(run);
        }
        return complete(pairs);
    }

    private static boolean touches(String inner, String brackets) {
        return !inner.isEmpty() && !SPACE.matcher(inner).matches() && !brackets.contains(inner);
    }

    private static void close(Run run, Deque<Run> open, Deque<Run> others, List<Pair> pairs) {
        while (run.left > 0) {
            var opener = open.peek();
            if (opener == null || (opener.left < 3 && run.left < 3 && opener.left != run.left)) return;
            int size = Math.min(2, Math.min(opener.left, run.left));
            pairs.add(new Pair(opener, run));
            opener.left -= size;
            run.left -= size;
            if (opener.left == 0) open.pop();
            while (!others.isEmpty() && others.peek().start > opener.start) others.pop();
        }
    }

    private static List<Pair> complete(List<Pair> pairs) {
        var partners = new HashMap<Run, List<Run>>();
        for (var pair : pairs) {
            partners.computeIfAbsent(pair.open(), r -> new ArrayList<>()).add(pair.close());
            partners.computeIfAbsent(pair.close(), r -> new ArrayList<>()).add(pair.open());
        }
        var broken = new HashSet<Run>();
        var queue = new ArrayDeque<Run>();
        partners.keySet().stream().filter(r -> r.left > 0).forEach(queue::add);
        while (!queue.isEmpty()) {
            var run = queue.poll();
            if (broken.add(run)) queue.addAll(partners.get(run));
        }
        return pairs.stream().filter(p -> !broken.contains(p.open()) && !broken.contains(p.close())).toList();
    }
}

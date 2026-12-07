package org.acme.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.UUID;

import org.acme.dto.SurveyDtos.CreateSurveyRequest;
import org.acme.entity.AuditEvent;
import org.acme.repository.AuditEventRepository;
import org.acme.repository.UserRepository;
import org.junit.jupiter.api.Test;

import io.quarkus.narayana.jta.QuarkusTransaction;
import io.quarkus.test.InjectMock;
import io.quarkus.test.junit.QuarkusTest;
import jakarta.inject.Inject;

@QuarkusTest
class GdprServiceDeleteAccountTest {

    @Inject
    GdprService gdprService;

    @Inject
    SurveyService surveys;

    @Inject
    UserRepository users;

    @Inject
    AuditService audit;

    @Inject
    AuditEventRepository events;

    @InjectMock
    KeycloakService keycloak;

    @Test
    void deletingTheAccountLeavesNoAuditEntryNamingTheUser() {
        var id = UUID.randomUUID().toString();
        var email = "gdpr=del/ete+" + UUID.randomUUID() + "@example.test";
        var sharedSurvey = UUID.randomUUID().toString();
        var apiKey = "key-" + UUID.randomUUID();
        QuarkusTransaction.requiringNew().run(() -> users.upsert(id, email, "Ada", true, null));
        String ownSurvey = surveys.create(id, new CreateSurveyRequest("Mine", null)).id();
        audit.record(id, "api_key.create", apiKey);
        audit.record("other-owner", "collaborator.add", sharedSurvey + "/" + email.toUpperCase() + "=EDITOR");
        audit.record("other-owner", "collaborator.remove", sharedSurvey + "/ " + email + " ");
        audit.record("other-owner", "collaborator.remove", sharedSurvey + "/" + id);
        audit.record("other-owner", "collaborator.remove", sharedSurvey + "/someone-else@example.test");

        QuarkusTransaction.requiringNew().run(() -> gdprService.deleteAccount(id));

        assertEquals(0L, QuarkusTransaction.requiringNew().call(() -> events.count("actorId", id)));
        String pseudonym = actorOf("api_key.create", apiKey);
        assertTrue(pseudonym.startsWith("deleted-"));
        assertEquals(pseudonym, actorOf("survey.delete", ownSurvey));
        assertEquals(1L, QuarkusTransaction.requiringNew().call(
            () -> events.count("actorId = ?1 and action = ?2", pseudonym, "account.delete")));
        assertEquals(3L, QuarkusTransaction.requiringNew().call(() -> events.count(
            "action like 'collaborator.%' and target = ?1", sharedSurvey + "/" + pseudonym)));
        assertEquals(1L, QuarkusTransaction.requiringNew().call(() -> events.count(
            "target", sharedSurvey + "/someone-else@example.test")));
    }

    @Test
    void anUnverifiedEmailIsNotTreatedAsTheUsers() {
        var id = UUID.randomUUID().toString();
        var email = "gdpr-unverified-" + UUID.randomUUID() + "@example.test";
        var target = UUID.randomUUID() + "/" + email + "=VIEWER";
        QuarkusTransaction.requiringNew().run(() -> users.upsert(id, email, "Ada", false, null));
        audit.record("other-owner", "collaborator.add", target);

        QuarkusTransaction.requiringNew().run(() -> gdprService.deleteAccount(id));

        assertEquals(1L, QuarkusTransaction.requiringNew().call(() -> events.count("target", target)));
    }

    private String actorOf(String action, String target) {
        return QuarkusTransaction.requiringNew().call(
            () -> events.find("action = ?1 and target = ?2", action, target).<AuditEvent>firstResult().actorId);
    }
}

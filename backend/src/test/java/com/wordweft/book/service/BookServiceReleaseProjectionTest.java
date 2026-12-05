package com.wordweft.book.service;

import com.wordweft.book.model.Book;
import com.wordweft.book.model.Chapter;
import com.wordweft.book.repository.BookRepository;
import com.wordweft.user.model.User;
import com.wordweft.user.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class BookServiceReleaseProjectionTest {
    private BookService service;
    private Book book;
    private Chapter published;
    private Chapter scheduled;
    private Instant earliestRelease;

    @BeforeEach
    void setUp() {
        service = new BookService();
        BookRepository books = mock(BookRepository.class);
        UserRepository users = mock(UserRepository.class);
        ContentAccessService access = mock(ContentAccessService.class);
        MongoTemplate mongo = mock(MongoTemplate.class);
        ReflectionTestUtils.setField(service, "bookRepository", books);
        ReflectionTestUtils.setField(service, "userRepository", users);
        ReflectionTestUtils.setField(service, "contentAccessService", access);
        ReflectionTestUtils.setField(service, "mongoTemplate", mongo);

        User author = new User();
        author.setId("author");
        author.setUsername("Writer");
        when(mongo.find(any(Query.class), eq(User.class))).thenReturn(List.of(author));

        published = new Chapter();
        published.setId("published");
        published.setTitle("Published");
        published.setContent("Visible");
        published.setStatus("published");
        published.setPublishedAt(Instant.now().minusSeconds(86_400));

        scheduled = new Chapter();
        scheduled.setId("scheduled");
        scheduled.setTitle("Secret draft");
        scheduled.setContent("Not public yet");
        scheduled.setStatus("scheduled");
        earliestRelease = Instant.now().plusSeconds(86_400);
        scheduled.setScheduledAt(earliestRelease);

        Chapter later = new Chapter();
        later.setId("later");
        later.setTitle("Later draft");
        later.setContent("Also private");
        later.setStatus("scheduled");
        later.setScheduledAt(Instant.now().plusSeconds(172_800));

        book = new Book();
        book.setId("book");
        book.setAuthorId("author");
        book.setTitle("North Star");
        book.setPublicationStatus("published");
        book.setChapters(List.of(published, scheduled, later));
    }

    @Test
    void publicProjectionHidesUnpublishedChaptersAndShowsOnlyEarliestRelease() {
        Map<String, Object> response = service.enrichBook(book, null);

        List<?> chapters = (List<?>) response.get("chapters");
        assertEquals(1, chapters.size());
        assertEquals(earliestRelease, response.get("nextScheduledReleaseAt"));
        Map<?, ?> publicChapter = (Map<?, ?>) chapters.get(0);
        assertFalse(publicChapter.containsKey("scheduledAt"));
        assertFalse(publicChapter.containsKey("publishedAt"));
    }

    @Test
    void ownerProjectionIncludesDraftsAndPrivateReleaseTimestamps() {
        Map<String, Object> response = service.enrichBook(book, "author");

        List<?> chapters = (List<?>) response.get("chapters");
        assertEquals(3, chapters.size());
        Map<?, ?> scheduledChapter = (Map<?, ?>) chapters.get(1);
        assertEquals(scheduled.getScheduledAt(), scheduledChapter.get("scheduledAt"));
        assertTrue(scheduledChapter.containsKey("publishedAt"));
    }
    @Test
    void ownerMetadataDistinguishesWithdrawnSnapshotsFromNeverPublishedDrafts() {
        Chapter withdrawn = new Chapter();
        withdrawn.setId("withdrawn");
        withdrawn.setStatus("draft");
        withdrawn.setPublishedContent("Previously public");
        Chapter neverPublished = new Chapter();
        neverPublished.setId("new-draft");
        neverPublished.setStatus("draft");
        book.setChapters(List.of(withdrawn, neverPublished));

        List<?> chapters = (List<?>) service.enrichBook(book, "author").get("chapters");
        assertEquals(true, ((Map<?, ?>) chapters.get(0)).get("publicationPositionLocked"));
        assertEquals(false, ((Map<?, ?>) chapters.get(1)).get("publicationPositionLocked"));
        var projection = BookMetadataProjection.fields().toJson();
        assertTrue(projection.contains("publicationPositionLocked"));
    }
}

package com.wordweft.book.controller;

import com.wordweft.book.model.Book;
import com.wordweft.book.service.BookActivityCounters;
import com.wordweft.book.model.Review;
import com.wordweft.book.repository.BookRepository;
import com.wordweft.book.repository.ReviewRepository;
import com.wordweft.security.services.UserDetailsImpl;
import com.wordweft.user.model.User;
import com.wordweft.user.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import com.mongodb.client.result.UpdateResult;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class ReviewControllerTest {
    final ReviewController controller = new ReviewController();
    final ReviewRepository reviews = mock(ReviewRepository.class);

    @BeforeEach void setup() {
        controller.reviewRepository = reviews;
        controller.counters = mock(BookActivityCounters.class);
        controller.bookRepository = mock(BookRepository.class);
        controller.userRepository = mock(UserRepository.class);
        controller.mongo = mock(MongoTemplate.class);
        when(controller.mongo.updateFirst(any(Query.class), any(Update.class), eq(Review.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
        Book book = new Book(); book.setId("story");
        when(controller.bookRepository.findById("story")).thenReturn(Optional.of(book));
        User user = new User(); user.setId("reader"); user.setUsername("Reader"); user.setAvatarUrl("");
        when(controller.userRepository.findById(anyString())).thenReturn(Optional.of(user));
        UserDetailsImpl principal = new UserDetailsImpl("reader", "Reader", "reader@example.test", "", List.of());
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(principal, null, principal.getAuthorities()));
    }
    @AfterEach void clearSession() { SecurityContextHolder.clearContext(); }

    @Test void reviewUpdatesNeverReplaceTheManuscriptDocument() {
        when(reviews.findByBookId("story")).thenReturn(List.of());
        Review input = new Review(); input.setRating(4); input.setComment("An ordinary reader review.");
        controller.addReview("story", input);
        verify(controller.bookRepository, never()).save(any(Book.class));
        verify(controller.counters).reviewsChanged("story", 0, 0.0);
    }

    @Test void editingKeepsTheExistingReviewAndReplies() {
        Review existing = new Review(); existing.setId("existing"); existing.setUserId("reader"); existing.setBookId("story"); existing.setDate(LocalDate.of(2026, 9, 1));
        existing.getReplies().add(new Review.Reply());
        when(reviews.findByBookId("story")).thenReturn(List.of(existing));
        Review update = new Review(); update.setRating(5); update.setComment("An updated review.");
        controller.addReview("story", update);
        var updates = ArgumentCaptor.forClass(Update.class);
        verify(controller.mongo).updateFirst(any(Query.class), updates.capture(), eq(Review.class));
        assertEquals(new Document("rating", 5).append("comment", "An updated review."),
                updates.getValue().getUpdateObject().get("$set"));
        verify(reviews, never()).save(any());
        assertEquals("existing", existing.getId()); assertEquals(1, existing.getReplies().size());
        assertEquals(LocalDate.of(2026, 9, 1), existing.getDate());
    }

    @Test void replyAppendsToTheReviewWithoutReplacingTheThread() {
        when(reviews.findByBookId("story")).thenReturn(List.of());
        assertEquals(200, controller.addReply("story", "review", Map.of("content", "A thoughtful reply.")).getStatusCode().value());

        var query = ArgumentCaptor.forClass(Query.class);
        var update = ArgumentCaptor.forClass(Update.class);
        verify(controller.mongo).updateFirst(query.capture(), update.capture(), eq(Review.class));
        assertEquals(new Document("_id", "review").append("bookId", "story"), query.getValue().getQueryObject());
        var push = (Document) update.getValue().getUpdateObject().get("$push");
        var reply = (Review.Reply) push.get("replies");
        assertEquals("reader", reply.getUserId());
        assertEquals("A thoughtful reply.", reply.getContent());
        verify(reviews, never()).save(any());
    }

    @Test void creatingIgnoresClientOwnedIdentifiersAndReplies() {
        when(reviews.findByBookId("story")).thenReturn(List.of());
        Review input = new Review(); input.setId("another-readers-review"); input.setUserId("another-reader"); input.setBookId("another-story"); input.setRating(4); input.setComment("A new review."); input.getReplies().add(new Review.Reply());
        controller.addReview("story", input);
        ArgumentCaptor<Review> saved = ArgumentCaptor.forClass(Review.class); verify(reviews).save(saved.capture());
        assertNull(saved.getValue().getId()); assertEquals("reader", saved.getValue().getUserId());
        assertEquals("story", saved.getValue().getBookId()); assertTrue(saved.getValue().getReplies().isEmpty());
    }
}

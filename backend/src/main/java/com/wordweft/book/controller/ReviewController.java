
package com.wordweft.book.controller;

import com.wordweft.book.model.Book;
import com.wordweft.book.model.Review;
import com.wordweft.book.repository.BookRepository;
import com.wordweft.book.service.BookActivityCounters;
import com.wordweft.book.repository.ReviewRepository;
import com.wordweft.security.services.UserDetailsImpl;
import com.wordweft.user.model.User;
import com.wordweft.user.repository.UserRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import jakarta.validation.Valid;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@CrossOrigin(origins = "*", maxAge = 3600)
@RestController
@RequestMapping("/api/books")
public class ReviewController {

    @Autowired ReviewRepository reviewRepository;
    @Autowired UserRepository userRepository;
    @Autowired BookRepository bookRepository;
    @Autowired BookActivityCounters counters;
    @Autowired MongoTemplate mongo;

    @GetMapping("/{bookId}/reviews")
    public ResponseEntity<?> getReviews(@PathVariable String bookId) {
        List<Review> reviews = reviewRepository.findByBookId(bookId);
        return ResponseEntity.ok(reviews.stream().map(this::enrichReview).collect(Collectors.toList()));
    }
    
    @PostMapping("/{bookId}/reviews")
    public ResponseEntity<?> addReview(@PathVariable String bookId, @Valid @RequestBody Review review) {
        UserDetailsImpl userDetails = (UserDetailsImpl) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        
        // The same form creates and edits a reader's review. Resolve the record
        // from the authenticated account, never from a client supplied ID.
        Review savedReview = reviewRepository.findByBookId(bookId).stream()
                .filter(item -> userDetails.getId().equals(item.getUserId()))
                .findFirst().orElseGet(Review::new);
        if (savedReview.getId() == null) {
            savedReview.setUserId(userDetails.getId());
            savedReview.setBookId(bookId);
            savedReview.setRating(review.getRating());
            savedReview.setComment(review.getComment());
            savedReview.setDate(LocalDate.now());
            reviewRepository.save(savedReview);
        } else {
            var target = Query.query(Criteria.where("_id").is(savedReview.getId())
                    .and("bookId").is(bookId).and("userId").is(userDetails.getId()));
            var update = new Update().set("rating", review.getRating()).set("comment", review.getComment());
            if (savedReview.getDate() == null) update.set("date", LocalDate.now());
            if (mongo.updateFirst(target, update, Review.class).getMatchedCount() == 0) {
                return ResponseEntity.status(409).body(Map.of("message", "The review changed. Refresh and try again."));
            }
        }
        updateBookStats(bookId);
        
        return getReviews(bookId);
    }
    
    @PostMapping("/{bookId}/reviews/{reviewId}/reply")
    public ResponseEntity<?> addReply(@PathVariable String bookId, @PathVariable String reviewId, @RequestBody Map<String, String> payload) {
        UserDetailsImpl userDetails = (UserDetailsImpl) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        
        String content = payload.get("content");
        if (content == null || content.isBlank() || content.length() > 2000) {
            return ResponseEntity.badRequest().body(Map.of("message", "Write a reply of 1 to 2,000 characters."));
        }

        Review.Reply reply = new Review.Reply();
        reply.setUserId(userDetails.getId());
        reply.setContent(content.trim());
        reply.setTimestamp(LocalDateTime.now());

        // Append in place so simultaneous replies and edits cannot replace the thread.
        var target = Query.query(Criteria.where("_id").is(reviewId).and("bookId").is(bookId));
        if (mongo.updateFirst(target, new Update().push("replies", reply), Review.class).getMatchedCount() == 0) {
            return ResponseEntity.notFound().build();
        }
        
        return getReviews(bookId);
    }
    
    @DeleteMapping("/{bookId}/reviews")
    public ResponseEntity<?> deleteReview(@PathVariable String bookId) {
        UserDetailsImpl userDetails = (UserDetailsImpl) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        reviewRepository.deleteByUserIdAndBookId(userDetails.getId(), bookId);
        updateBookStats(bookId);
        return getReviews(bookId);
    }
    
    private void updateBookStats(String bookId) {
        List<Review> reviews = reviewRepository.findByBookId(bookId);
        double avg = reviews.stream().mapToInt(Review::getRating).average().orElse(0.0);
        counters.reviewsChanged(bookId, reviews.size(), Math.round(avg * 10.0) / 10.0);
    }
    
    private Map<String, Object> enrichReview(Review review) {
        Map<String, Object> map = new HashMap<>();
        map.put("id", review.getId());
        map.put("bookId", review.getBookId());
        map.put("rating", review.getRating());
        map.put("comment", review.getComment());
        map.put("date", review.getDate());
        map.put("sentiment", review.getSentiment());
        map.put("userId", review.getUserId());
        
        User user = userRepository.findById(review.getUserId()).orElse(new User());
        map.put("user", getUserSummary(user));
        
        // Enrich Replies
        List<Map<String, Object>> enrichedReplies = review.getReplies().stream().map(reply -> {
            Map<String, Object> rMap = new HashMap<>();
            rMap.put("id", reply.getId());
            rMap.put("content", reply.getContent());
            rMap.put("timestamp", reply.getTimestamp());
            User replyUser = userRepository.findById(reply.getUserId()).orElse(new User());
            rMap.put("user", getUserSummary(replyUser));
            return rMap;
        }).collect(Collectors.toList());
        
        map.put("replies", enrichedReplies);
        
        return map;
    }
    
    private Map<String, String> getUserSummary(User user) {
        Map<String, String> userMap = new HashMap<>();
        userMap.put("id", user.getId());
        userMap.put("name", user.getUsername());
        userMap.put("avatarUrl", user.getAvatarUrl());
        return userMap;
    }
}

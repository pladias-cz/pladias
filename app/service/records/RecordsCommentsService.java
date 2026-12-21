package service.records;

import dto.atlas.RecordCommentDto;
import io.ebean.DB;
import io.ebean.ExpressionList;
import io.ebean.SqlUpdate;
import io.ebean.Transaction;
import models.*;
import models.Record;
import play.mvc.Http;
import utils.SessionUtils;
import utils.TimestampUtils;

import java.text.SimpleDateFormat;
import java.util.List;
import java.util.Map;

/**
 * Service for record comments.
 * Provides business logic for CRUD operations on record comments.
 */
public class RecordsCommentsService {

    /**
     * Get all comments for a specific record.
     *
     * @param recordId the record ID
     * @return list of RecordCommentDto
     */
    public List<RecordCommentDto> getRecordComments(Long recordId) {
        ExpressionList<RecordComment> query = RecordComment.find().query()
            .where()
            .eq("record_id", recordId);

        List<RecordComment> comments = query.findList();

        return comments.stream()
            .map(RecordCommentDto::fromRecordComment)
            .toList();
    }

    /**
     * Create a new comment on a record.
     *
     * @param request  the HTTP request
     * @param recordId the record ID from request body
     * @param message  the comment message
     * @return map with created comment data
     */
    public Map<String, Object> createComment(Http.Request request, Long recordId, String message) {
        User currentUser = SessionUtils.getCurrentUser(request.session());

        Record record = Record.find().byId(recordId);

        RecordComment comment = new RecordComment();
        comment.setRecord(record);
        comment.setAuthor(currentUser);
        comment.setMessage(message.trim());
        comment.setImported(false);
        comment.setDeleted(false);
        comment.setResolved(false);
        comment.save();

        RecordHistory recHistory = RecordHistory.build(
            recordId, currentUser, RecordChangeType.COMMENT,
            "comment added", "", message.trim(), comment.getId());
        recHistory.save();

        return Map.of(
            "id", comment.getId(),
            "message", comment.getMessage(),
            "createTimestamp", comment.getCreateTimestamp() != null ?
                comment.getCreateTimestamp().toString() : null
        );
    }

    /**
     * Update an existing comment.
     *
     * @param commentId   the comment ID
     * @param message     the new message
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with updated comment data
     */
    public Map<String, Object> updateComment(Long commentId, String message, User currentUser, Record record) {
        RecordComment comment = RecordComment.find().byId(commentId);

        String oldMessage = comment.getMessage();
        comment.setMessage(message.trim());
        comment.update();

        RecordHistory recHistory = RecordHistory.build(
            record.getId(), currentUser, RecordChangeType.COMMENT,
            "comment updated", oldMessage, message.trim(), commentId);
        recHistory.save();

        return Map.of(
            "id", comment.getId(),
            "message", comment.getMessage()
        );
    }

    /**
     * Delete (soft delete) a comment.
     *
     * @param commentId   the comment ID
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with deletion status
     */
    public Map<String, Object> deleteComment(Long commentId, User currentUser, Record record) {
        RecordComment comment = RecordComment.find().byId(commentId);

        String oldMessage = comment.getMessage();
        comment.setDeleted(true);
        comment.update();

        deleteAllUserCommentAssociations(comment);

        RecordHistory recHistory = RecordHistory.build(
            record.getId(), currentUser, RecordChangeType.COMMENT,
            "comment deleted", oldMessage, "", commentId);
        recHistory.save();

        return Map.of(
            "id", comment.getId(),
            "deleted", true
        );
    }

    /**
     * Resolve a comment.
     *
     * @param commentId   the comment ID
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with resolution status
     */
    public Map<String, Object> resolveComment(Long commentId, User currentUser, Record record) {
        RecordComment comment = RecordComment.find().byId(commentId);

        comment.setResolved(true);
        comment.setResolvedTimestamp(TimestampUtils.getTimestamp(new java.util.Date()));
        comment.setResolvedBy(currentUser);
        comment.update();

        deleteAllUserCommentAssociations(comment);

        RecordHistory recHistory = RecordHistory.build(
            record.getId(), currentUser, RecordChangeType.COMMENT,
            "comment resolved", "",
            String.format("comment #%d resolved", commentId), commentId);
        recHistory.save();

        return Map.of(
            "id", comment.getId(),
            "resolved", true,
            "resolvedById", currentUser.getId(),
            "resolvedByName", currentUser.getFullname(),
            "resolvedTimestamp", comment.getResolvedTimestamp() != null ?
                comment.getResolvedTimestamp().toString() : null
        );
    }

    /**
     * Append the comment text to the record's note ({@code Record.note} – legacy
     * „Přidat text komentáře do poznámky“) and delete the comment, in one step. Legacy moved the text
     * out of the comment so that the resolver kept it while getting rid of the comment itself.
     * <p>
     * The appended entry is attributed so authorship and time survive the comment deletion:
     * {@code Autor Komentující, dd.MM.yyyy HH:mm: text}. Prázdná poznámka začíná rovnou takovou
     * entry; do neprázdné se vkládá za středník a mezeru. Jde o jméno <em>autor komentáře</em> (ne řešitele)
     * a o čas vytvoření komentáře. Při běžné editaci poznámky ({@code PATCH {key: IMPORTCOMMENT}})
     * se žádné hlavičky nevkládají – formát platí jen pro tento mechanismus.
     *
     * @param comment     the comment to move out (already loaded by the caller)
     * @param currentUser the current user (resolver)
     * @return map with the deleted comment id and the new record note
     */
    public Map<String, Object> moveCommentTextToRecordComment(RecordComment comment, User currentUser) {
        Record record = comment.getRecord();

        // Atribuce položky: autor komentáře + čas jeho vytvoření (ne autora přesunu / času přesunu),
        // aby zůstala dohledatelná i po smazání komentáře.
        java.util.Date commentedAt = comment.getCreateTimestamp() != null
            ? comment.getCreateTimestamp() : new java.util.Date(); // obrana proti imported bez timestampu
        String timestamp = new SimpleDateFormat("dd.MM.yyyy HH:mm").format(commentedAt);
        // importované komentáře mohou mít author_id NULL (schema to dovoluje)
        String authorName = comment.getAuthor() != null ? comment.getAuthor().getFullname() : "import";
        String message = comment.getMessage() != null ? comment.getMessage() : "";
        String entry = authorName + ", " + timestamp + ": " + message;

        String oldNote = record.getNote() == null ? "" : record.getNote();
        String note = oldNote.isEmpty() ? entry : oldNote + "; " + entry;
        record.setNote(note);
        record.update();
        RecordHistory.build(
            record.getId().longValue(), currentUser, RecordChangeType.DESCRIPTION,
            "import_comment_edit", oldNote, note).save();

        deleteComment(comment.getId(), currentUser, record);

        return Map.of(
            "id", comment.getId(),
            "note", note
        );
    }

    /**
     * Execute a transaction for moving a comment's text into the record note and deleting the comment.
     *
     * @param comment     the comment to move out
     * @param currentUser the current user
     * @return map with the deleted comment id and the new record note
     */
    public Map<String, Object> moveCommentTextInTransaction(RecordComment comment, User currentUser) {
        try (Transaction transaction = DB.beginTransaction()) {
            Map<String, Object> result = moveCommentTextToRecordComment(comment, currentUser);
            transaction.commit();
            return result;
        }
    }

    /**
     * Execute a transaction for creating a comment.
     *
     * @param request  the HTTP request
     * @param recordId the record ID
     * @param message  the comment message
     * @return map with created comment data
     */
    public Map<String, Object> createCommentInTransaction(Http.Request request, Long recordId, String message) {
        try (Transaction transaction = DB.beginTransaction()) {
            Map<String, Object> result = createComment(request, recordId, message);
            transaction.commit();
            return result;
        }
    }

    /**
     * Execute a transaction for updating a comment.
     *
     * @param commentId   the comment ID
     * @param message     the new message
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with updated comment data
     */
    public Map<String, Object> updateCommentInTransaction(Long commentId, String message, User currentUser, Record record) {
        try (Transaction transaction = DB.beginTransaction()) {
            Map<String, Object> result = updateComment(commentId, message, currentUser, record);
            transaction.commit();
            return result;
        }
    }

    /**
     * Execute a transaction for deleting a comment.
     *
     * @param commentId   the comment ID
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with deletion status
     */
    public Map<String, Object> deleteCommentInTransaction(Long commentId, User currentUser, Record record) {
        try (Transaction transaction = DB.beginTransaction()) {
            Map<String, Object> result = deleteComment(commentId, currentUser, record);
            transaction.commit();
            return result;
        }
    }

    /**
     * Execute a transaction for resolving a comment.
     *
     * @param commentId   the comment ID
     * @param currentUser the current user
     * @param record      the record associated with the comment
     * @return map with resolution status
     */
    public Map<String, Object> resolveCommentInTransaction(Long commentId, User currentUser, Record record) {
        try (Transaction transaction = DB.beginTransaction()) {
            Map<String, Object> result = resolveComment(commentId, currentUser, record);
            transaction.commit();
            return result;
        }
    }

    /**
     * Helper method to delete all user-comment associations
     *
     * @param comment the comment
     */
    private void deleteAllUserCommentAssociations(RecordComment comment) {
        String query = String.format("DELETE FROM atlas.users_comments WHERE comments_id=%d;", comment.getId());
        SqlUpdate update = DB.sqlUpdate(query);
        update.execute();
    }
}

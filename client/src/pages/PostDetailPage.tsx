import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import AppShell from "../components/layout/AppShell";
import Icon from "../components/Icon";
import AiAssistantCard from "../components/ui/AiAssistantCard";
import TopicBadge from "../components/ui/TopicBadge";
import UserAvatar from "../components/ui/UserAvatar";
import VoteBlock from "../components/ui/VoteBlock";
import BookmarkButton from "../components/ui/BookmarkButton";
import ContentActionMenu from "../components/ui/ContentActionMenu";
import LoadingState, { LoadingLabel } from "../components/ui/LoadingState";
import { API_URL, apiUrl, mutationFetch } from "../utils/api";
import { getAuthToken, getStoredUser } from "../utils/authStorage";
import { getRecentActivity } from "../utils/recentActivity";

function formatFileSize(size: number) {
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageAttachment(mimeType: string) {
  return mimeType.startsWith("image/");
}

function resolveAttachmentUrl(fileUrl: string) {
  if (!fileUrl) {
    return "";
  }

  return fileUrl.startsWith("http") ? fileUrl : `${API_URL}${fileUrl}`;
}

export default function PostDetailPage() {
  const { id } = useParams(); // gets the post id from the URL
  const navigate = useNavigate();
  const [post, setPost] = useState(null);
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState("");
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyContent, setReplyContent] = useState("");
  const [replyIsAnonymous, setReplyIsAnonymous] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [recentItems, setRecentItems] = useState([]);
  const postActionClass =
    "post-detail-action flex h-10 items-center gap-1.5 px-4 text-sm font-bold";

  const user = getStoredUser(); // gets the saved user from the browser
  const userId = user?.id;

  // asks the backend for one post using id
  const fetchPost = useCallback(async () => {
    try {
      const token = getAuthToken();
      const res = await fetch(apiUrl(`/api/posts/${id}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();

      if (!res.ok) {
        navigate("/"); // post not found, go home
        return;
      }

      setPost(data);
    } catch (err) {
      console.error("Failed to fetch post:", err);
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  // asks the backend for all comments belonging to this post
  const fetchComments = useCallback(async () => {
    try {
      const token = getAuthToken();
      const res = await fetch(
        apiUrl(`/api/posts/${id}/comments`),
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
      );
      const data = await res.json();
      setComments(data);
    } catch (err) {
      console.error("Failed to fetch comments:", err);
    }
  }, [id]);

  useEffect(() => {
    if (!userId) {
      navigate("/login");
      return;
    }

    // runs when the page loads or whenever id changes
    fetchPost();
    fetchComments();
  }, [fetchComments, fetchPost, navigate, userId]);

  // Keep the right sidebar in sync with the forum home's recent activity.
  useEffect(() => {
    const fetchRecentItems = async () => {
      setRecentItems(await getRecentActivity());
    };

    fetchRecentItems();
    window.addEventListener("focus", fetchRecentItems);

    return () => {
      window.removeEventListener("focus", fetchRecentItems);
    };
  }, [userId]);

  // send typed comment text to backend
  // If successful, it clears the form and reloads comments
  const handleSubmitComment = async () => {
    if (!newComment.trim()) {
      setError("Comment cannot be empty");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      // token is needed because adding a comment requires authentication
      const token = getAuthToken();

      const res = await mutationFetch(
        apiUrl(`/api/posts/${id}/comments`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            content: newComment,
            is_anonymous: isAnonymous,
          }),
        },
      );

      const data = await res.json();

      if (!res.ok) {
        setError(data.error);
        return;
      }

      // Clear the input and refresh comments
      setNewComment("");
      setIsAnonymous(false);
      fetchComments();
    } catch (err) {
      setError("Something went wrong. Is your server running?");
    } finally {
      setSubmitting(false);
    }
  };

  // send a reply under a specific comment
  const handleSubmitReply = async (parentCommentId) => {
    if (!replyContent.trim()) {
      setError("Reply cannot be empty");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const token = getAuthToken(); // only logged in users can reply

      const res = await mutationFetch(
        apiUrl(`/api/posts/${id}/comments`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            content: replyContent,
            is_anonymous: replyIsAnonymous,
            parent_comment_id: parentCommentId, // also send info about parent comment when submitting
          }),
        },
      );

      const data = await res.json();

      if (!res.ok) {
        setError(data.error);
        return;
      }

      // clear reply box
      setReplyingTo(null);
      setReplyContent("");
      setReplyIsAnonymous(false);
      fetchComments();
    } catch (err) {
      setError("Something went wrong. Is your server running?");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCommentKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();
    handleSubmitComment();
  };

  const handleReplyKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    parentCommentId,
  ) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();
    handleSubmitReply(parentCommentId);
  };

  // toggle upvote, reload comments
  const handleCommentUpvote = async (commentId) => {
    const token = getAuthToken(); // gets user's authentication token

    const res = await mutationFetch(
      apiUrl(`/api/posts/${id}/comments/${commentId}/upvote`),
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      },
    ); // go to toggle upvote route
    const data = await res.json();

    setComments((currentComments) =>
      currentComments.map((comment) =>
        comment.id === commentId
          ? {
              ...comment,
              upvoted: data.upvoted,
              upvotes: Number(comment.upvotes) + (data.upvoted ? 1 : -1),
            }
          : comment,
      ),
    );
  };

  // toggle upvote then reload the post
  const handlePostUpvote = async () => {
    const token = getAuthToken();

    const res = await mutationFetch(apiUrl(`/api/posts/${id}/upvote`), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }); // go to toggle upvote route
    const data = await res.json();

    setPost((currentPost) => ({
      ...currentPost,
      upvoted: data.upvoted,
      upvotes: Number(currentPost.upvotes) + (data.upvoted ? 1 : -1),
    }));
  };

  const deletePost = async () => {
    const res = await mutationFetch(apiUrl(`/api/posts/${id}`), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${getAuthToken()}` },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not delete post");
    navigate("/");
  };

  const deleteComment = async (commentId) => {
    const res = await mutationFetch(
      apiUrl(`/api/posts/${id}/comments/${commentId}`),
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${getAuthToken()}` },
      },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not delete comment");
    setComments((currentComments) =>
      currentComments.filter((comment) => comment.id !== commentId),
    );
  };

  const topLevelComments = comments.filter(
    (comment) => !comment.parent_comment_id,
  );
  const postDate = post?.post_date || post?.published_at || post?.created_at;
  const repliesByParentId = comments.reduce((groups, comment) => {
    if (comment.parent_comment_id) {
      groups[comment.parent_comment_id] =
        groups[comment.parent_comment_id] || [];
      groups[comment.parent_comment_id].push(comment);
    }

    return groups;
  }, {}); // builds a lookup object that groups replies by their parent's id
  // repliesByParentId[X] returns the replies to comment X

  // recursive renderer lets every reply behave like a normal comment
  // if a reply has its own replies, this function calls itself again
  const renderCommentCard = (comment, depth = 0) => {
    const canOpenProfile = !comment.is_anonymous && comment.user_id;
    const profilePath = canOpenProfile ? `/users/${comment.user_id}` : null;
    const replies = repliesByParentId[comment.id] || []; // replies to the current comment/reply
    const isReplying = replyingTo === comment.id;
    const isNested = depth > 0;
    const depthColor = depth % 3 === 1 ? "border-l-primary/25" : "border-l-orange-200";
    const avatarSize = isNested ? "h-9 w-9 text-xs" : "h-10 w-10 text-sm";
    const wrapperIndent = isNested
      ? `post-detail-reply-branch ml-4 border-l-2 ${depthColor} pl-4 sm:ml-6`
      : ""; // later recursive calls, bigger depth => more indent levels
    const actionClass =
      "post-detail-action flex h-10 items-center gap-1.5 px-4 text-xs font-bold";
    const avatar = (
      <UserAvatar
        avatarUrl={comment.avatar_url}
        className={avatarSize}
        name={comment.username}
        userId={canOpenProfile ? comment.user_id : null}
      />
    );

    const toggleReplyBox = () => {
      if (replyingTo === comment.id) {
        setReplyingTo(null);
        setReplyContent("");
        setReplyIsAnonymous(false);
        return;
      }

      setReplyingTo(comment.id);
      setReplyContent("");
      setReplyIsAnonymous(false);
    };

    return (
      <div
        className={`post-detail-comment-branch ${wrapperIndent} space-y-3`}
        key={comment.id}
      >
        <article
          className={`post-detail-comment-card relative overflow-hidden border border-slate-200 bg-white ${
            isNested ? "p-4" : "p-5"
          }`}
        >
          <div className="post-detail-comment-author mb-4 flex min-w-0 items-center gap-3">
            {canOpenProfile ? (
              <Link
                aria-label={`View ${comment.username}'s profile`}
                className="transition-transform hover:-translate-y-0.5"
                to={profilePath}
              >
                {avatar}
              </Link>
            ) : (
              avatar
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-app-muted">
                {canOpenProfile ? (
                  <Link
                    className="font-bold text-app-text transition-colors hover:text-primary hover:underline"
                    to={profilePath}
                  >
                    {comment.username}
                  </Link>
                ) : (
                  <span className="font-bold text-app-text">
                    {comment.username}
                  </span>
                )}
                <span>-</span>
                <span>{new Date(comment.created_at).toLocaleDateString()}</span>
              </div>
            </div>
          </div>

          <p className="text-sm leading-6 text-app-text">{comment.content}</p>

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-surface-variant pt-4 text-xs font-semibold text-app-muted">
            <VoteBlock
              active={comment.upvoted}
              count={comment.upvotes}
              onUpvote={() => handleCommentUpvote(comment.id)}
              variant="detail"
            />
            <button
              className={actionClass}
              onClick={toggleReplyBox}
              type="button"
            >
              <Icon name="message" className="h-4 w-4" />
              Reply
            </button>
            <ContentActionMenu
              isAuthor={String(user?.id) === String(comment.user_id)}
              label={comment.parent_comment_id ? "reply" : "comment"}
              onDelete={() => deleteComment(comment.id)}
              postId={id}
              targetId={comment.id}
            />
          </div>
        </article>
        {isReplying && (
          <div className="post-detail-reply-editor border border-primary/15 bg-white p-4">
            <textarea
              className="app-input post-detail-textarea min-h-16 resize-none bg-white py-2 text-sm"
              onChange={(event) => setReplyContent(event.target.value)}
              onKeyDown={(event) => handleReplyKeyDown(event, comment.id)}
              placeholder={`Reply to ${comment.username}...`}
              value={replyContent}
            />
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex cursor-pointer select-none items-center gap-3">
                <button
                  aria-pressed={replyIsAnonymous}
                  className={`post-detail-toggle relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    replyIsAnonymous ? "bg-primary" : "bg-surface-highest"
                  }`}
                  onClick={() => setReplyIsAnonymous(!replyIsAnonymous)}
                  type="button"
                >
                  <span
                    className={`absolute left-1 top-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      replyIsAnonymous ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
                <span className="text-sm font-semibold text-app-muted">
                  Reply anonymously
                </span>
              </label>

              <div className="flex gap-2">
                <button
                  className="post-detail-button-secondary"
                  onClick={() => {
                    setReplyingTo(null);
                    setReplyContent("");
                    setReplyIsAnonymous(false);
                  }}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="post-detail-button-primary"
                  disabled={submitting}
                  onClick={() => handleSubmitReply(comment.id)}
                  type="button"
                >
                  {submitting ? (
                    <LoadingLabel>Replying</LoadingLabel>
                  ) : (
                    "Reply"
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* then for each reply, call this same function again */}
        {replies.map((reply) => renderCommentCard(reply, depth + 1))}
      </div>
    );
  };

  if (loading) {
    return (
      <AppShell contextualPlaceholder="Search post..." user={user}>
        <LoadingState
          detail="Preparing the discussion, attachments, and replies."
          label="Loading discussion"
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      contextualPlaceholder="Search post..."
      sidebarSize="compact"
      sidebar={
        <div className="forum-sidebar-stack post-detail-sidebar space-y-4">
          <AiAssistantCard
            description="Summarize this thread, find related discussions, or ask for study tips."
            title="Ask About This Thread"
          />

          {/* Same recent activity panel used on the forum home page. */}
          <section className="app-section-card forum-recent-panel">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-app-muted">
              Recent
            </h2>
            {recentItems.length > 0 ? (
              <div className="space-y-3 text-sm font-semibold text-app-text">
                {recentItems.map((item) => (
                  <Link
                    className="forum-recent-link group block rounded-lg border border-slate-200 bg-white p-3 shadow-sm ring-1 ring-slate-900/5"
                    key={`${item.type}-${item.id}`}
                    to={item.path}
                  >
                    <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-app-muted">
                      {item.type === "group" ? "Group" : "Post"}
                    </span>
                    {item.title}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-app-muted">
                Open a post or study group to see it here.
              </p>
            )}
          </section>
        </div>
      }
      user={user}
    >
      <div className="post-detail-refresh space-y-6">
        <Link
          className="post-detail-back inline-flex w-fit items-center gap-2 px-4 py-2.5 text-sm font-bold text-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20"
          to="/"
        >
          <Icon name="arrowLeft" className="h-4 w-4 shrink-0" />
          <span>Back to forum</span>
        </Link>

        {/* Main post card */}
        {post && (
          <article className="post-detail-main relative overflow-hidden border border-slate-200 bg-white p-5 md:p-6">
            <div className="post-detail-author mb-5 flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {post.is_anonymous || !post.user_id ? (
                  <UserAvatar
                    avatarUrl={post.avatar_url}
                    className="h-11 w-11 text-sm"
                    name={post.username}
                    userId={null}
                  />
                ) : (
                  <Link
                    aria-label={`View ${post.username}'s profile`}
                    className="transition-all hover:-translate-y-0.5"
                    to={`/users/${post.user_id}`}
                  >
                    <UserAvatar
                      avatarUrl={post.avatar_url}
                      className="h-11 w-11 text-sm"
                      name={post.username}
                      userId={post.user_id}
                    />
                  </Link>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-app-muted">
                    {post.is_anonymous || !post.user_id ? (
                      <span className="font-bold text-app-text">
                        {post.username}
                      </span>
                    ) : (
                      <Link
                        className="font-bold text-app-text transition-colors hover:text-primary hover:underline"
                        to={`/users/${post.user_id}`}
                      >
                        {post.username}
                      </Link>
                    )}
                    <span>-</span>
                    <span>
                      {new Date(postDate).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              </div>

              <div className="shrink-0">
                <TopicBadge topic={post.topic} />
                {post.module_code && post.module_year && <Link className="text-sm font-semibold text-primary" to={`/modules/${post.module_year}/${post.module_code}`}>{post.module_code} · {post.module_year}</Link>}
              </div>
            </div>

            <h1 className="post-detail-title text-2xl font-bold leading-tight text-app-text md:text-3xl">
              {post.title}
            </h1>

            {post.content && (
              <p className="post-detail-content mt-4 whitespace-pre-wrap text-sm leading-7 text-app-muted md:text-base">
                {post.content}
              </p>
            )}

            {Array.isArray(post.attachments) && post.attachments.length > 0 && (
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {post.attachments.map((attachment) => {
                  const attachmentUrl = resolveAttachmentUrl(attachment.file_url);
                  const isImage = isImageAttachment(attachment.mime_type || "");

                  return (
                    <a
                      className="post-detail-attachment group overflow-hidden border border-slate-200 bg-white"
                      href={attachmentUrl}
                      key={attachment.id || attachment.storage_key}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {isImage ? (
                        <div className="aspect-video bg-surface-low">
                          <img
                            alt={attachment.original_name}
                            className="h-full w-full object-cover"
                            loading="lazy"
                            src={attachmentUrl}
                          />
                        </div>
                      ) : (
                        <div className="flex min-h-24 items-center gap-3 px-4 py-3">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-fixed text-primary">
                            <Icon name="file" className="h-6 w-6" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-app-text group-hover:text-primary">
                              {attachment.original_name}
                            </p>
                            <p className="mt-1 text-xs font-semibold text-app-muted">
                              {formatFileSize(attachment.file_size)}
                            </p>
                          </div>
                        </div>
                      )}

                      {isImage && (
                        <div className="flex items-center justify-between gap-3 px-4 py-3">
                          <p className="truncate text-sm font-bold text-app-text group-hover:text-primary">
                            {attachment.original_name}
                          </p>
                          <span className="shrink-0 text-xs font-semibold text-app-muted">
                            {formatFileSize(attachment.file_size)}
                          </span>
                        </div>
                      )}
                    </a>
                  );
                })}
              </div>
            )}

            <div className="post-detail-actions mt-6 flex flex-wrap items-center gap-3 border-t border-surface-variant pt-4 text-sm font-semibold text-app-muted">
              <VoteBlock
                active={post.upvoted}
                count={post.upvotes}
                onUpvote={handlePostUpvote}
                variant="detail"
              />
              <button
                className={postActionClass}
                type="button"
              >
                <Icon name="message" className="h-4 w-4" />
                Reply
              </button>
              <button
                className={postActionClass}
                type="button"
              >
                <Icon name="share" className="h-4 w-4" />
                Share
              </button>
              <BookmarkButton postId={id}/>
              <ContentActionMenu
                isAuthor={String(user?.id) === String(post.user_id)}
                label="post"
                onDelete={deletePost}
                postId={id}
                targetId={id}
              />
            </div>
          </article>
        )}

        {/* Comment input */}
        <section className="app-card post-detail-composer p-5">
          <h2 className="mb-4 text-lg font-bold text-app-text">
            {comments.length} Comment{comments.length !== 1 ? "s" : ""}
          </h2>

          {error && (
            <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm font-semibold text-app-danger">
              {error}
            </div>
          )}

          <textarea
            className="app-input post-detail-textarea min-h-28 resize-none"
            onChange={(e) => setNewComment(e.target.value)}
            onKeyDown={handleCommentKeyDown}
            placeholder="What are your thoughts?"
            value={newComment}
          />

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex cursor-pointer select-none items-center gap-3">
              <button
                aria-pressed={isAnonymous}
                className={`post-detail-toggle relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  isAnonymous ? "bg-primary" : "bg-surface-highest"
                }`}
                onClick={() => setIsAnonymous(!isAnonymous)}
                type="button"
              >
                <span
                  className={`absolute left-1 top-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    isAnonymous ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
              <span className="text-sm font-semibold text-app-muted">
                Comment anonymously
              </span>
            </label>

            <div className="flex gap-2">
              <button
                className="post-detail-button-secondary"
                onClick={() => {
                  setNewComment("");
                  setIsAnonymous(false);
                  setError("");
                }}
                type="button"
              >
                Cancel
              </button>
              <button
                className="post-detail-button-primary"
                disabled={submitting}
                onClick={handleSubmitComment}
                type="button"
              >
                {submitting ? (
                  <LoadingLabel>Posting</LoadingLabel>
                ) : (
                  "Comment"
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Comments list */}
        {comments.length === 0 ? (
          <section className="app-card post-detail-empty p-8 text-center text-sm text-app-muted">
            No comments yet. Be the first!
          </section>
        ) : (
          <div className="post-detail-thread space-y-4">
            {topLevelComments.map((comment) => renderCommentCard(comment))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

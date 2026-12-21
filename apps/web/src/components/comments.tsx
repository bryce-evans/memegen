import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { find } from "linkifyjs";
import { COMMENT_MAX_LENGTH, isListed, type Comment, type Meme } from "@memegen/shared";
import { Button, PageHeader, Text, TextArea } from "@memegen/ui";
import { createComment, deleteComment, listComments } from "../api.ts";
import { useUser } from "../auth.tsx";
import { useAction } from "../useAction.ts";
import { usePaged } from "../usePaged.ts";
import { ErrorView, PagedList, TimeAgo } from "./common.tsx";

function linkedComment(body: string): ReactNode {
  const links = find(body, "url", { defaultProtocol: "https" });
  if (links.length === 0) return body;
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const link of links) {
    if (!/^https?:\/\//i.test(link.href)) continue;
    parts.push(body.slice(offset, link.start));
    parts.push(
      <Link key={link.start} to={link.href} target="_blank" rel="noopener noreferrer nofollow ugc" data-testid="comment-link">
        {link.value}
      </Link>,
    );
    offset = link.end;
  }
  parts.push(body.slice(offset));
  return parts;
}

/**
 * Mirrors the server's delete rule: a comment with replies stays as a placeholder; otherwise it goes, and a
 * placeholder parent left without replies goes with it.
 */
function removeComment(items: Comment[], target: Comment): Comment[] {
  if (target.parentId === null) {
    return target.replies.length > 0
      ? items.map((c) => (c.id === target.id ? { ...c, body: "", deleted: true } : c))
      : items.filter((c) => c.id !== target.id);
  }
  return items.flatMap((c) => {
    if (c.id !== target.parentId) return [c];
    const replies = c.replies.filter((r) => r.id !== target.id);
    return c.deleted && replies.length === 0 ? [] : [{ ...c, replies }];
  });
}

/** Discussion under a meme: top-level comments with one level of replies. `onCountChange` gets ±1 per post/delete. */
export function Comments({ meme, onCountChange }: { meme: Meme; onCountChange: (delta: number) => void }) {
  const list = usePaged<Comment>(meme.id, (offset) => listComments(meme.id, { offset }));
  const open = isListed(meme);

  function added(comment: Comment) {
    onCountChange(1);
    list.setItems((items) =>
      comment.parentId === null
        ? [...items, comment]
        : items.map((c) => (c.id === comment.parentId ? { ...c, replies: [...c.replies, comment] } : c)),
    );
  }

  async function remove(comment: Comment) {
    await deleteComment(comment.id);
    onCountChange(-1);
    list.setItems((items) => removeComment(items, comment));
  }

  return (
    <section id="comments" className="comments" data-testid="comments" aria-busy={list.loading}>
      <PageHeader level={2} title={`Discussion (${meme.commentCount})`} />
      {!open && <Text tone="muted">Posting this meme publicly opens the discussion.</Text>}
      <PagedList
        list={list}
        empty={open && <Text tone="muted">No comments yet. Start the discussion!</Text>}
        paging="button"
        moreLabel="More comments"
      >
        {(comments) => (
          <ol className="comment-list">
            {comments.map((c) => (
              <li key={c.id}>
                <CommentItem comment={c} canReply={open} memeOwnerId={meme.owner.id} onPosted={added} onDelete={remove} />
              </li>
            ))}
          </ol>
        )}
      </PagedList>
      {open && <CommentForm memeId={meme.id} parentId={null} onPosted={added} />}
    </section>
  );
}

function CommentItem(props: {
  comment: Comment;
  canReply: boolean;
  /** The meme's owner may delete any comment on it, besides each author their own. */
  memeOwnerId: string;
  onPosted: (comment: Comment) => void;
  onDelete: (comment: Comment) => Promise<void>;
}) {
  const { comment, canReply, memeOwnerId, onPosted, onDelete } = props;
  const user = useUser();
  const [replying, setReplying] = useState(false);
  const { busy, error, run } = useAction();
  const isReply = comment.parentId !== null;
  const canDelete = user.isAdmin || user.id === comment.author.id || user.id === memeOwnerId;

  function remove() {
    if (window.confirm("Delete this comment?")) void run(() => onDelete(comment));
  }

  return (
    <article className="comment" data-testid="comment" data-comment-id={comment.id} data-deleted={comment.deleted || undefined}>
      {/* A deleted comment kept for its replies shows only "deleted": no author, time, or actions. */}
      {!comment.deleted && (
        <Text size="sm" tone="muted" className="comment-meta">
          <Link to={`/u/${comment.author.username}`} data-testid="comment-author">
            @{comment.author.username}
          </Link>
          {" · "}
          <TimeAgo iso={comment.createdAt} />
        </Text>
      )}
      <Text tone={comment.deleted ? "muted" : "default"} className="comment-body" data-testid="comment-body">
        {comment.deleted ? <em data-testid="comment-deleted">deleted</em> : linkedComment(comment.body)}
      </Text>
      {!comment.deleted && (
        <div className="comment-actions">
          {!isReply && canReply && (
            <Button size="sm" variant="quiet" pressed={replying} onClick={() => setReplying((r) => !r)} data-testid="comment-reply">
              Reply
            </Button>
          )}
          {canDelete && (
            <Button size="sm" variant="quiet" disabled={busy} onClick={remove} data-testid="comment-delete">
              Delete
            </Button>
          )}
        </div>
      )}
      {error !== null && <ErrorView error={error} />}
      {replying && (
        <CommentForm
          memeId={comment.memeId}
          parentId={comment.id}
          onPosted={(reply) => {
            setReplying(false);
            onPosted(reply);
          }}
        />
      )}
      {comment.replies.length > 0 && (
        <ol className="comment-replies">
          {comment.replies.map((r) => (
            <li key={r.id}>
              <CommentItem comment={r} canReply={false} memeOwnerId={memeOwnerId} onPosted={onPosted} onDelete={onDelete} />
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/** New top-level comment (`parentId` null) or a reply to a top-level comment. */
function CommentForm({ memeId, parentId, onPosted }: { memeId: string; parentId: string | null; onPosted: (comment: Comment) => void }) {
  const [body, setBody] = useState("");
  const [expanded, setExpanded] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const { busy, error, setError, run } = useAction();
  const reply = parentId !== null;

  function reset() {
    setBody("");
    setExpanded(false);
    setError(null);
    input.current?.style.removeProperty("height");
    input.current?.blur();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    void run(async () => {
      const comment = await createComment(memeId, body.trim(), parentId);
      reset();
      onPosted(comment);
    });
  }

  return (
    <form className="comment-form" onSubmit={submit}>
      <div className="comment-composer" data-testid={reply ? "reply-composer" : "comment-composer"}>
        <TextArea
          ref={input}
          onFocus={() => setExpanded(true)}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={reply ? "Write a reply…" : "Add a comment…"}
          aria-label={reply ? "Reply" : "Comment"}
          maxLength={COMMENT_MAX_LENGTH}
          rows={1}
          disabled={busy}
          data-testid={reply ? "reply-input" : "comment-input"}
        />
        {expanded && (
          <div className="comment-composer-actions">
            <Button type="button" size="sm" disabled={busy} onClick={reset} data-testid={reply ? "reply-cancel" : "comment-cancel"}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy || !body.trim()} data-testid={reply ? "reply-submit" : "comment-submit"}>
              {reply ? "Reply" : "Comment"}
            </Button>
          </div>
        )}
      </div>
      {error !== null && <ErrorView error={error} />}
    </form>
  );
}

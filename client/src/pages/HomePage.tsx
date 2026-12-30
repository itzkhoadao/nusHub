// useState stores what the user types.
// fetch() sends data requests to your Express backend.
// localStorage remembers the logged-in user after refresh.

import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppShell from "../components/layout/AppShell";
import AiAssistantCard from "../components/ui/AiAssistantCard";
import DiscussionCard from "../components/ui/DiscussionCard";
import LoadingState from "../components/ui/LoadingState";
import { apiUrl, mutationFetch } from "../utils/api";
import { getAuthToken, getStoredUser } from "../utils/authStorage";
import { getRecentActivity } from "../utils/recentActivity";

const TOPICS = [
  "All",
  "Modules",
  "Housing",
  "Food",
  "Buses",
  "Facilities",
  "General",
];

export default function HomePage() {
  const [posts, setPosts] = useState([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestVersion = useRef(0);
  const activeSearch = useRef("");
  const [topic, setTopic] = useState("All");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const [following,setFollowing]=useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError,setLoadError]=useState(false);
  const [recentItems, setRecentItems] = useState([]);
  const navigate = useNavigate();

  const user = getStoredUser();
  const userId = user?.id;
  const searchRef = useRef(search);

  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  // asks the backend for posts
  // URLSearchParams safely builds query strings
  const fetchPosts = useCallback(async (searchText = searchRef.current, offset = 0) => {
    const version = offset === 0 ? ++requestVersion.current : requestVersion.current;
    setLoadError(false);
    if (offset === 0) { activeSearch.current = searchText; setLoading(true); setHasMore(false); }
    else setLoadingMore(true);

    try {
      const params = new URLSearchParams({ sort, offset: String(offset) });
      if(following)params.set("following","true");

      if (topic !== "All") {
        params.set("topic", topic);
      }

      if (searchText.trim()) {
        params.set("search", searchText.trim());
      }

      const token = getAuthToken();
      const res = await fetch(apiUrl(`/api/posts?${params}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }); // send a request to backend URL
      const data = await res.json(); // take the response
      if (!res.ok || !Array.isArray(data)) throw new Error("Could not load posts");
      if (version !== requestVersion.current) return;
      setPosts(current => offset === 0 ? data : [...current, ...data.filter(post => !current.some(existing => existing.id === post.id))]);
      setNextOffset(offset + data.length); setHasMore(data.length === 50);
    } catch (err) {
      if(version===requestVersion.current)setLoadError(true);
      console.error("Failed to fetch posts:", err);
    } finally {
      if (version === requestVersion.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [sort, topic, following]);

  // Redirect to login if not logged in
  // If logged in, fetch posts whenever topic or sort changes
  useEffect(() => {
    if (!userId) {
      navigate("/login");
      return;
    }

    fetchPosts();
  }, [fetchPosts, navigate, userId]);

  // reads user's 3 most recently opened posts/groups from the database
  useEffect(() => {
    const fetchRecentItems = async () => {
      setRecentItems(await getRecentActivity());
    };

    fetchRecentItems();

    const handleFocus = () => {
      fetchRecentItems();
    };

    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [userId]);

  // handleSearch runs whenenever user searches
  const handleSearch = (searchText = search) => {
    fetchPosts(searchText);
  };

  // clearSearch removes the search text and fetches the full feed again
  const clearSearch = () => {
    setSearch("");
    fetchPosts("");
  };

  // toggle an upvote for the current user
  // refreshes posts so upvote count is shown
  const handleUpvote = async (postId) => {
    const token = getAuthToken();
    const res = await mutationFetch(apiUrl(`/api/posts/${postId}/upvote`), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();

    setPosts((currentPosts) =>
      currentPosts.map((post) =>
        post.id === postId
          ? {
              ...post,
              upvoted: data.upvoted,
              upvotes: Number(post.upvotes) + (data.upvoted ? 1 : -1),
            }
          : post,
      ),
    );
  };

  const handleDeletePost = async (postId) => {
    const res = await mutationFetch(apiUrl(`/api/posts/${postId}`), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${getAuthToken()}` },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not delete post");
    setPosts((currentPosts) =>
      currentPosts.filter((post) => post.id !== postId),
    );
  };

  return (
    <AppShell
      contextualPlaceholder="Search forum..."
      onSearchChange={setSearch}
      onSearchClear={clearSearch}
      onSearchSubmit={handleSearch}
      searchValue={search}
      sidebarSize="compact"
      sidebar={
        <div className="forum-sidebar-stack space-y-4">
          <AiAssistantCard />

          {/* Right sidebar remembers posts/groups the user opened recently */}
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
      <div className="forum-refresh space-y-6">
        {/* Hero summary: tells the user what this feed is for */}
        <section className="app-hero forum-hero">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary-fixed-dim">
            NUSHub Community
          </p>
          <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
                Campus conversations, organized.
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-white/80">
                Browse module advice, housing questions, food tips, transport
                updates, and student discussions in one structured feed.
              </p>
            </div>
            <Link className="forum-hero-cta shrink-0" to="/create-post">
              <span>Create Post</span>
              <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </section>

        {/* Sort and topic filters. Search lives in the topbar now. */}
        <section className="app-section-card forum-filter-panel">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-app-muted">
                Browse Feed
              </h2>
              <p className="mt-1 text-sm text-app-muted">
                Use the top search bar, then refine by sort or topic.
              </p>
            </div>

            <div className="forum-sort-control flex w-fit">
              {["recent", "popular"].map((option) => (
                <button
                  className={sort === option ? "is-active" : ""}
                  key={option}
                  onClick={() => setSort(option)}
                  type="button"
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 mt-4"><button type="button" aria-pressed={!following} className={!following?"app-button-primary":"app-button-secondary"} onClick={()=>setFollowing(false)}>All discussions</button><button type="button" aria-pressed={following} className={following?"app-button-primary":"app-button-secondary"} onClick={()=>setFollowing(true)}>Following</button><Link to="/modules" className="app-button-secondary">Explore modules</Link><Link to="/profile" className="app-button-secondary">Manage follows</Link></div>
          <div className="forum-topic-filters mt-4 flex flex-wrap gap-2">
            {TOPICS.map((item) => (
              <button
                className={topic === item ? "is-active" : ""}
                key={item}
                onClick={() => setTopic(item)}
                type="button"
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        {/* Posts */}
        {loading ? (
          <LoadingState
            detail="Refreshing the latest campus conversations."
            label="Loading discussions"
            rows={3}
            variant="feed"
          />
        ) : loadError ? (
          <section role="alert" className="app-empty-state"><p>Could not load discussions.</p><button className="app-button-primary mt-3" onClick={()=>void fetchPosts(activeSearch.current)}>Retry discussions</button></section>
        ) : posts.length === 0 ? (
          <section className="app-empty-state">
            <h2 className="text-xl font-bold text-app-text">No posts yet</h2>
            <p className="mt-2 text-sm text-app-muted">
              {following?"Follow topics or modules to personalize this feed.":"Be the first to start a discussion."}
            </p>
            <Link className="app-button-primary mt-5" to="/create-post">
              Create a post
            </Link>
          </section>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => (
              <DiscussionCard
                key={post.id}
                onDelete={handleDeletePost}
                onUpvote={handleUpvote}
                post={post}
              />
            ))}
            {hasMore && <button type="button" className="app-button-secondary" disabled={loadingMore} onClick={() => void fetchPosts(activeSearch.current, nextOffset)}>{loadingMore ? "Loading…" : "Load more discussions"}</button>}
          </div>
        )}
      </div>
    </AppShell>
  );
}

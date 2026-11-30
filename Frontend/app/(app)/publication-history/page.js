"use client";

import { useState } from "react";
import { Clock3, FileText, RefreshCw } from "lucide-react";
import { RequireBusiness } from "@/components/layout/require-business";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { Badge, CardSkeleton, EmptyState, ErrorState } from "@/components/ui/feedback";
import { useApi } from "@/lib/use-api";
import { getPublicationHistory } from "@/lib/api/post-publications";
import { formatDateTime, truncate } from "@/lib/format";
import { platformLabel } from "@/lib/post-rules";

const PAGE_SIZE = 20;
const STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "publishing", label: "Publishing" },
  { value: "published", label: "Published" },
  { value: "failed", label: "Failed" },
];
const PLATFORMS = [
  { value: "all", label: "All platforms" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "google_business", label: "Google Business Profile" },
];
const TONES = { pending: "neutral", publishing: "info", published: "success", failed: "danger" };

function PublicationRow({ item }) {
  const post = item.postId || {};
  const account = item.socialAccountId || {};
  const title = post.title || truncate(post.content || "Untitled post", 72);
  return (
    <li className="px-5 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-sm">{title}</p>
          {post.title && post.content && <p className="mt-1 text-sm text-muted">{truncate(post.content, 130)}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span>{platformLabel(item.platform)}</span>
            {account.accountName && <span>Account: {account.accountName}</span>}
            <span>{formatDateTime(item.publishedAt || item.updatedAt || item.createdAt)}</span>
          </div>
          {item.errorMessage && <p className="mt-2 text-sm text-red-700">{item.errorMessage}</p>}
          {item.externalPostId && <p className="mt-1 text-xs text-muted">Post ID: {item.externalPostId}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone={TONES[item.status] || "neutral"}>{item.status}</Badge>
          {item.attemptCount > 0 && <span className="text-xs text-muted">Attempts: {item.attemptCount}</span>}
        </div>
      </div>
    </li>
  );
}

function PublicationHistoryContent({ business }) {
  const activeBusinessId = business._id;
  const [status, setStatus] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [page, setPage] = useState(1);
  const key = [activeBusinessId, status, platform, page];
  const { data, loading, error, reload } = useApi(
    () => getPublicationHistory(activeBusinessId, {
      status: status === "all" ? undefined : status,
      platform: platform === "all" ? undefined : platform,
      page,
      limit: PAGE_SIZE,
    }),
    key,
    { enabled: Boolean(activeBusinessId) }
  );

  const publications = data?.publications || [];
  const pagination = data?.pagination || { page: 1, total: 0, totalPages: 0 };

  function changeFilter(setter) {
    return (event) => { setter(event.target.value); setPage(1); };
  }

  return (
    <>
      <PageHeader
        title="Publication History"
        description="Track every social publishing attempt across your active business accounts."
        actions={<Button variant="secondary" onClick={reload} loading={loading}><RefreshCw className="h-4 w-4" aria-hidden /> Refresh</Button>}
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <Select label="Status" value={status} onChange={changeFilter(setStatus)}>
          {STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
        <Select label="Platform" value={platform} onChange={changeFilter(setPlatform)}>
          {PLATFORMS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </div>

      {loading && !data && <div className="space-y-3"><CardSkeleton lines={3} /><CardSkeleton lines={3} /></div>}
      {error && <ErrorState error={error} onRetry={reload} title="Couldn't load publication history" />}
      {!loading && !error && data && publications.length === 0 && (
        <EmptyState
          icon={Clock3}
          title="No publication activity yet"
          description="When you publish or schedule posts to connected social accounts, their attempts and results will appear here."
        />
      )}
      {publications.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
            <p className="text-sm font-medium">Publishing activity</p>
            <p className="text-xs text-muted">{pagination.total} {pagination.total === 1 ? "record" : "records"}</p>
          </div>
          <ul className="divide-y divide-line">
            {publications.map((item) => <PublicationRow key={item._id} item={item} />)}
          </ul>
        </Card>
      )}
      {pagination.totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <span className="text-muted">Page {pagination.page} of {pagination.totalPages}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={page >= pagination.totalPages || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}


export default function PublicationHistoryPage() {
  return <RequireBusiness>{(business) => <PublicationHistoryContent business={business} />}</RequireBusiness>;
}

import RunView from "@/components/RunView";

export default async function RunPage({ params }: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await params;
  return <RunView projectId={id} runId={runId} />;
}

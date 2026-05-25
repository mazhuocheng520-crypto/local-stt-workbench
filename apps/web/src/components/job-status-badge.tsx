import { Badge } from "@/components/ui/badge";

export function JobStatusBadge({ status }: { status: string }) {
  if (status === "succeeded") {
    return <Badge variant="success">已完成</Badge>;
  }
  if (status === "failed") {
    return <Badge variant="destructive">失败</Badge>;
  }
  if (status === "running") {
    return <Badge variant="info">转写中</Badge>;
  }
  return <Badge variant="secondary">等待中</Badge>;
}

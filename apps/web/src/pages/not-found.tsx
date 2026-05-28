import { Link } from "react-router-dom";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { appTitle, useDocumentTitle } from "./_shared";

export function NotFoundPage() {
  useDocumentTitle(`页面不存在 · ${appTitle}`);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 animate-fade-in">
      <section className="w-full max-w-md rounded-lg border bg-card p-6 text-center shadow-sm">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-foreground">这个页面不存在</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          链接可能写错了，或者这个页面已经被移走。
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button asChild variant="outline">
            <Link to="/">回首页</Link>
          </Button>
          <Button asChild>
            <Link to="/app">回工作区</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}

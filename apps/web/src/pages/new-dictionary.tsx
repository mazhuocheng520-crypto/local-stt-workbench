import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { appTitle, useDocumentTitle } from "./_shared";

export function NewDictionaryPage() {
  useDocumentTitle(`记忆 · ${appTitle}`);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-6 py-8">
      <header className="border-b pb-5">
        <Link to="/dictionaries" className="text-sm text-muted-foreground hover:underline">
          返回记忆
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-normal">新建词典</h1>
      </header>

      <section className="rounded-lg border p-6">
        <h2 className="text-lg font-medium">现在不需要手动新建词典</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          “通用词汇”会自动创建，你只要在记忆首页批量录入专业词，或导入单列“专业词”CSV。错词本会在 M8 自动生成，项目词典会在 M9 根据项目资料生成。
        </p>
        <Button asChild className="mt-5">
          <Link to="/dictionaries">回到记忆</Link>
        </Button>
      </section>
    </main>
  );
}

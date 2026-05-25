import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { appTitle, useDocumentTitle } from "./_shared";

export function NewDictionaryPage() {
  useDocumentTitle(`记忆 · ${appTitle}`);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "记忆中心", to: "/app/dictionaries" }, { label: "新建词典" }]}
        title="新建词典"
        description="当前版本会自动维护通用词典、错词本和项目词典。"
      />

      <section className="panel p-6">
        <h2 className="text-lg font-medium">现在不需要手动新建词典</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          “通用词汇”会自动创建，你只要在记忆首页批量录入专业词，或导入单列“专业词”CSV。错词本会在 M8 自动生成，项目词典会在 M9 根据项目资料生成。
        </p>
        <Button asChild className="mt-5">
          <Link to="/app/dictionaries">回到记忆中心</Link>
        </Button>
      </section>
    </div>
  );
}

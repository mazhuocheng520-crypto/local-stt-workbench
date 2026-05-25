import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getSettings,
  saveSettings,
  testAsrSettings,
  testLlmSettings,
  testTosSettings,
} from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";
import { appTitle, useDocumentTitle } from "./_shared";

type SettingField = {
  key: string;
  label: string;
  secret?: boolean;
  checkbox?: boolean;
  help?: string;
  placeholder?: string;
};

type SettingGroup = {
  title: string;
  test?: "asr" | "tos" | "llm";
  fields: SettingField[];
};

const settingGroups: SettingGroup[] = [
  {
    title: "AI 大模型",
    test: "llm" as const,
    fields: [
      { key: "llm.active", label: "大模型服务商（LLM Provider）", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "API 密钥（API Key）", secret: true },
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口地址（Endpoint）",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "启用深度思考",
        checkbox: true,
        help: "校对默认不需要深度思考，关闭更省 token。",
      },
    ],
  },
  {
    title: "豆包 ASR · 通用凭证",
    test: "asr" as const,
    fields: [
      { key: "volcengine.asr.appId", label: "应用 ID（App ID）", secret: true },
      { key: "volcengine.asr.appKey", label: "应用密钥（App Key）", secret: true },
      { key: "volcengine.asr.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.asr.resourceId", label: "资源 ID（Resource ID）" },
      { key: "volcengine.asr.engineType", label: "引擎类型（Engine Type）" },
    ],
  },
  {
    title: "豆包 ASR · 新版 API Key",
    fields: [
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版 API 密钥（X-Api-Key）",
        secret: true,
        help: "新版控制台 API Key。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    title: "TOS 对象存储",
    test: "tos" as const,
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.tos.secretKey", label: "访问密钥 Secret（Secret Key）", secret: true },
      { key: "volcengine.tos.region", label: "地域（Region）" },
      { key: "volcengine.tos.bucket", label: "存储桶名称（Bucket）" },
      { key: "volcengine.tos.endpoint", label: "访问域名（Endpoint）", placeholder: "留空使用 tos-{region}.volces.com" },
    ],
  },
];

export function SettingsPage() {
  useDocumentTitle(`设置 · ${appTitle}`);
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const [form, setForm] = useState<Record<string, string>>({});
  const [testMessage, setTestMessage] = useState("");

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => saveSettings(form),
    onSuccess: async (data) => {
      setForm(data.settings);
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      setTestMessage("设置已保存");
    },
  });

  const asrTestMutation = useMutation({
    mutationFn: testAsrSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "ASR 测试成功" : "ASR 测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "ASR 测试失败")),
  });

  const tosTestMutation = useMutation({
    mutationFn: testTosSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "TOS 测试成功" : "TOS 测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "TOS 测试失败")),
  });

  const llmTestMutation = useMutation({
    mutationFn: testLlmSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "AI 大模型测试成功" : "AI 大模型测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "AI 大模型测试失败")),
  });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 px-6 py-8">
      <header className="flex items-start justify-between gap-4 border-b pb-5">
        <div>
          <Link to="/" className="text-sm text-muted-foreground hover:underline">
            返回项目列表
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal">设置</h1>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => window.dispatchEvent(new CustomEvent("open-history"))}>
            操作历史
          </Button>
          <Button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? "保存中..." : "保存"}
          </Button>
        </div>
      </header>

      {settingsQuery.isLoading && <p className="text-sm text-muted-foreground">正在加载设置...</p>}
      {settingsQuery.isError && <p className="text-sm text-destructive">设置加载失败</p>}

      {settingGroups.map((group) => (
        <section key={group.title} className="rounded-lg border">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <h2 className="text-lg font-medium">{group.title}</h2>
            {group.test === "asr" && (
              <Button
                type="button"
                variant="outline"
                disabled={asrTestMutation.isPending}
                onClick={() => asrTestMutation.mutate()}
              >
                {asrTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
            {group.test === "tos" && (
              <Button
                type="button"
                variant="outline"
                disabled={tosTestMutation.isPending}
                onClick={() => tosTestMutation.mutate()}
              >
                {tosTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
            {group.test === "llm" && (
              <Button
                type="button"
                variant="outline"
                disabled={llmTestMutation.isPending}
                onClick={() => llmTestMutation.mutate()}
              >
                {llmTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
          </div>
          <div className="grid gap-4 p-5 md:grid-cols-2">
            {group.fields.map((field) => (
              <div key={field.key} className="block">
                <span className="text-sm font-medium">{field.label}</span>
                {field.secret ? (
                  <SecretInput
                    value={form[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))}
                  />
                ) : field.checkbox ? (
                  <label className="mt-3 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={(form[field.key] ?? "false") === "true"}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, [field.key]: event.target.checked ? "true" : "false" }))
                      }
                    />
                    开启
                  </label>
                ) : (
                  <input
                    className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                    value={form[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onChange={(event) => setForm((current) => ({ ...current, [field.key]: event.target.value }))}
                  />
                )}
                {field.help && <p className="mt-1 text-xs text-muted-foreground">{field.help}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}

      {(testMessage || saveMutation.isError) && (
        <p className={saveMutation.isError ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {saveMutation.isError ? toUserErrorMessage(saveMutation.error, "设置保存失败，请稍后重试") : testMessage}
        </p>
      )}
    </main>
  );
}

function SecretInput({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="mt-2 flex h-10 items-center rounded-md border focus-within:ring-2 focus-within:ring-ring">
      <input
        className="h-full min-w-0 flex-1 rounded-l-md px-3 text-sm outline-none"
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? "隐藏" : "显示"}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}

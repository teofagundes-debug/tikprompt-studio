"use client";

import { type DragEvent, type FormEvent, useEffect, useMemo, useState } from "react";
import { buildPromptOutput, getPromptChips } from "@/lib/prompt";
import { ReadyImages } from "./ready-images";

type Prompt = {
  id: string;
  title: string;
  description: string;
  category: string;
  template: string;
  tool: string | null;
  duration: string | null;
  takeType: string | null;
  scriptGroup: string | null;
  takeOrder: number | null;
  tone: string | null;
  cta: string | null;
  thumb: string | null;
  speechLines: string[];
  lineTokenPrefix: string | null;
  lineSectionTitle: string | null;
  lineHelp: string | null;
  appendLines: boolean;
  productId: string;
  businessId: string;
};

type Product = {
  id: string;
  name: string;
  description: string;
  copyColor: string;
  imageUrl: string | null;
  _count?: { readyImages: number };
  weeklyFocus: boolean;
  favoriteGroup: string | null;
  businessId: string;
  prompts: Prompt[];
};

type Business = {
  id: string;
  name: string;
  niche: string;
  initials: string;
  color: string;
  favoriteGroups: string[];
  products: Product[];
};

type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  forcePasswordChange: boolean;
  plan: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  lastPaymentAt: string | null;
  subscriptionStatus: string;
};

type AdminUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  plan: string | null;
  paymentId: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  lastPaymentAt: string | null;
  forcePasswordChange: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  _count: { businesses: number };
};

type AiUsageSummary = {
  model: string;
  total: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  month: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  byUser: Array<{
    userId: string;
    name: string;
    email: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;
};

type VideoSpeechPreview = {
  scriptGroup: string;
  promptIds: string[];
  partCount: number;
  generationIndex: number;
  strategy: {
    name: string;
    hookStyle: string;
    focus: string;
  } | null;
  avoidSpeeches: string[];
  items: Array<{
    promptId: string;
    title: string;
    role: string;
    takeOrder: number;
    speech: string;
  }>;
};

type VideoSpeechFormatTarget = {
  scriptGroup: string;
  prompts: Prompt[];
};

const categories = ["Imagem", "Video", "Copy"];
const defaultVideoTypes = ["1-POV", "2-UGC"];
const defaultFavoriteGroups = ["Semana"];
const speechRoleOptions = ["Gancho", "Interesse", "CTA"];
const approximateUsdBrlRate = 5.5;
const speechHeaderPattern = /SPEECH\s*\(\s*Portuguese\s*BR\s*\)\s*:?/i;
const speechDividerPattern = /^\s*[-=]{3,}\s*$/m;
const customVideoTypesKey = "tikprompt-video-types";

function sameText(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function normalizeFavoriteGroups(groups?: string[] | null) {
  const normalized = [...new Set((groups?.length ? groups : defaultFavoriteGroups).map((item) => item.trim()).filter(Boolean))];
  return normalized.length ? normalized : defaultFavoriteGroups;
}

function productFavoriteGroup(product?: Pick<Product, "favoriteGroup" | "weeklyFocus"> | null) {
  if (!product) return "";
  return product.favoriteGroup || (product.weeklyFocus ? "Semana" : "");
}

function productIsInFavoriteGroup(product: Pick<Product, "favoriteGroup" | "weeklyFocus">, group: string) {
  return sameText(productFavoriteGroup(product), group);
}

function firstProductForGroup(business: Business, group: string) {
  if (group === "all") return business.products[0];
  return business.products.find((item) => productIsInFavoriteGroup(item, group)) ?? business.products[0];
}

function categoryLabel(value: string) {
  return value === "Video" ? "Vídeo" : value;
}

function categoryTabLabel(value: string) {
  return value === "Copy" ? "Copy-postagens" : categoryLabel(value);
}

function takeTypeLabel(value: string) {
  const normalized = value === "varios takes" ? "+de 3 takes" : value;
  return normalized.replace(/\btakes\b/gi, "partes").replace(/\btake\b/gi, "parte");
}

function matchesTakeType(promptTakeType: string | null, selectedTakeType: string) {
  const value = promptTakeType ?? defaultVideoTypes[0];
  if (selectedTakeType === "+de 3 takes") return value === "+de 3 takes" || value === "varios takes";
  return sameText(value, selectedTakeType);
}

function inferScriptNumber(title: string) {
  const match = title.match(/(\d+)\s*$/);
  return match ? Number(match[1]) : null;
}

function inferTakeOrder(title: string) {
  const normalized = title.trim().toLowerCase();
  if (normalized.startsWith("gatilho")) return 1;
  if (normalized.startsWith("interesse")) return 2;
  if (normalized.startsWith("cta")) return 3;
  const match = normalized.match(/(?:take|parte)\s*(\d+)/);
  return match ? Number(match[1]) : 99;
}

function inferSpeechRole(prompt: Pick<Prompt, "title" | "description" | "takeOrder">) {
  const text = `${prompt.description} ${prompt.title}`.toLowerCase();
  if (text.includes("gancho") || text.includes("gatilho")) return "Gancho";
  if (text.includes("interesse") || text.includes("benef")) return "Interesse";
  if (text.includes("cta") || text.includes("carrinho") || text.includes("chamada")) return "CTA";
  if (prompt.takeOrder === 1) return "Gancho";
  if (prompt.takeOrder === 3) return "CTA";
  return "Interesse";
}

function speechRoleForSelectedFormat(partIndex: number, partCount: number) {
  if (partCount === 1) return "Gancho + Interesse + CTA";
  if (partCount === 2) return partIndex === 0 ? "Gancho + Interesse" : "Interesse + CTA";
  if (partIndex === 0) return "Gancho";
  if (partIndex === partCount - 1) return "CTA";
  return "Interesse";
}

function scriptGroupForPrompt(prompt: Prompt) {
  if (prompt.scriptGroup) return normalizeScriptGroup(prompt.scriptGroup);
  const scriptNumber = inferScriptNumber(prompt.title);
  return scriptNumber ? `Video ${scriptNumber}` : "Video sem grupo";
}

function scriptGroupLabel(value: string) {
  return normalizeScriptGroup(value).replace(/^Roteiro/i, "Video");
}

function normalizeScriptGroup(value: string) {
  const normalized = value.trim().replace(/^Roteiro/i, "Video");
  return normalized.replace(/\s*[-–—]\s*(?:Take|Parte)\s*\d+\s*$/i, "").trim() || "Video sem grupo";
}

function parseScriptGroupInput(value: string, currentTakeOrder: number | null) {
  const takeMatch = value.match(/(?:Take|Parte)\s*(\d+)\s*$/i);
  return {
    scriptGroup: normalizeScriptGroup(value),
    takeOrder: takeMatch ? Number(takeMatch[1]) : currentTakeOrder
  };
}

function takeOrderForPrompt(prompt: Prompt) {
  return prompt.takeOrder ?? inferTakeOrder(prompt.title);
}

function sortScriptGroups(left: string, right: string) {
  const leftNumber = inferScriptNumber(left);
  const rightNumber = inferScriptNumber(right);
  if (leftNumber && rightNumber) return leftNumber - rightNumber;
  if (leftNumber) return -1;
  if (rightNumber) return 1;
  return left.localeCompare(right, "pt-BR");
}

function extractSpeechLines(template: string) {
  const match = speechHeaderPattern.exec(template);
  if (!match) return [];

  const sectionStart = match.index + match[0].length;
  const rest = template.slice(sectionStart);
  const sectionEnd = rest.search(speechDividerPattern);
  const rawBody = (sectionEnd >= 0 ? rest.slice(0, sectionEnd) : rest).trim();
  const body = rawBody
    .replace(/^["'“”]+/, "")
    .replace(/["'“”]+$/, "")
    .trim();

  return body
    .split(/\n+/)
    .map((line) =>
      line
        .trim()
        .replace(/^[-*]\s*/, "")
        .replace(/^["'“”]+/, "")
        .replace(/["'“”]+$/, "")
        .trim()
    )
    .filter((line) => line && !/^[-=]{3,}$/.test(line));
}

function hasOnlySpeechTokens(lines: string[]) {
  return lines.length > 0 && lines.every((line) => /^\{[^}]+\}$/.test(line));
}

function resolveSpeechLinesFromTemplate(template: string, fallback: string[]) {
  if (!speechHeaderPattern.test(template)) return [];
  const speechLines = extractSpeechLines(template);
  return hasOnlySpeechTokens(speechLines) ? fallback : speechLines;
}

function formatSpeechSection(speechLines: string[]) {
  const body = speechLines.length ? `"${speechLines.join("\n\n")}"` : "\"\"";
  return `SPEECH (Portuguese BR):\n\n${body}`;
}

function syncSpeechSection(template: string, speechLines: string[]) {
  const match = speechHeaderPattern.exec(template);
  const speechSection = formatSpeechSection(speechLines);

  if (!match) {
    return `${template.trimEnd()}\n\n---\n\n${speechSection}`;
  }

  const sectionStart = match.index;
  const afterHeader = match.index + match[0].length;
  const rest = template.slice(afterHeader);
  const nextDivider = rest.search(/\n\s*[-=]{3,}\s*(?=\n|$)/);
  const sectionEnd = nextDivider >= 0 ? afterHeader + nextDivider : template.length;

  return `${template.slice(0, sectionStart)}${speechSection}${template.slice(sectionEnd)}`;
}

function toDateInput(value?: string | null) {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

function formatDate(value?: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(value));
}

function formatUsd(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 4 }).format(value || 0);
}

function formatApproxBrlFromUsd(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 }).format((value || 0) * approximateUsdBrlRate);
}

function scriptGroupNumber(value?: string | null) {
  const match = String(value ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : "";
}

function daysUntil(value?: string | null) {
  if (!value) return null;
  const today = new Date();
  const expires = new Date(value);
  today.setHours(0, 0, 0, 0);
  expires.setHours(0, 0, 0, 0);
  return Math.ceil((expires.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

function subscriptionInfo(user: { expiresAt: string | null; plan?: string | null; subscriptionStatus?: string }) {
  if (!user.expiresAt) {
    return { label: user.plan ? `Ativo - ${user.plan}` : "Ativo", tone: "active" };
  }

  const remaining = daysUntil(user.expiresAt);
  const date = formatDate(user.expiresAt);
  if (remaining !== null && remaining < 0) return { label: `Vencido em ${date}`, tone: "expired" };
  if (remaining !== null && remaining <= 5) return { label: `Vence em ${remaining} dias - ${date}`, tone: "warning" };
  return { label: `Ativo até ${date}`, tone: "active" };
}

function HelpDot({ text }: { text: string }) {
  return (
    <span className="help-dot" title={text} aria-label={text}>
      ?
    </span>
  );
}

function normalizePromptForEditor(prompt: Prompt) {
  const normalizedPrompt = prompt.takeType === "varios takes" ? { ...prompt, takeType: "+de 3 takes" } : prompt;
  if (normalizedPrompt.category !== "Video" || !normalizedPrompt.lineTokenPrefix) return normalizedPrompt;

  const speechLines = extractSpeechLines(normalizedPrompt.template);
  if (!speechLines.length || hasOnlySpeechTokens(speechLines)) return normalizedPrompt;

  return { ...normalizedPrompt, speechLines };
}

async function readJson(response: Response) {
  const text = await response.text();
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 220) };
  }
}

function resizeProductImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Nao foi possivel ler a imagem."));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("Nao foi possivel carregar a imagem."));
      image.onload = () => {
        const maxSize = 520;
        const ratio = Math.min(maxSize / image.width, maxSize / image.height, 1);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * ratio));
        canvas.height = Math.max(1, Math.round(image.height * ratio));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("Nao foi possivel preparar a imagem."));
          return;
        }

        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.76));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function Home() {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserPhone, setNewUserPhone] = useState("");
  const [newUserPlan, setNewUserPlan] = useState("");
  const [generatedAccess, setGeneratedAccess] = useState("");
  const [businessId, setBusinessId] = useState("");
  const [productId, setProductId] = useState("");
  const [category, setCategory] = useState("Imagem");
  const [videoTakeType, setVideoTakeType] = useState(defaultVideoTypes[0]);
  const [videoTypesByBusiness, setVideoTypesByBusiness] = useState<Record<string, string[]>>({});
  const [view, setView] = useState<"home" | "library" | "admin" | "password">("home");
  const [promptId, setPromptId] = useState("");
  const [draft, setDraft] = useState<Prompt | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [productPickerMode, setProductPickerMode] = useState("all");
  const [favoriteGroupName, setFavoriteGroupName] = useState(defaultFavoriteGroups[0]);
  const [productDescriptionDraft, setProductDescriptionDraft] = useState("");
  const [copyColorModalOpen, setCopyColorModalOpen] = useState(false);
  const [copyColorDraft, setCopyColorDraft] = useState("");
  const [copyStoreOpen, setCopyStoreOpen] = useState(false);
  const [productImagePreviewOpen, setProductImagePreviewOpen] = useState(false);
  const [copiedPromptId, setCopiedPromptId] = useState("");
  const [draggedPromptId, setDraggedPromptId] = useState("");
  const [generatingSpeech, setGeneratingSpeech] = useState(false);
  const [speechGenerationIndex, setSpeechGenerationIndex] = useState(0);
  const [generatingVideoSpeechGroup, setGeneratingVideoSpeechGroup] = useState("");
  const [videoSpeechPreview, setVideoSpeechPreview] = useState<VideoSpeechPreview | null>(null);
  const [videoSpeechFormatTarget, setVideoSpeechFormatTarget] = useState<VideoSpeechFormatTarget | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [sidebarHidden, setSidebarHidden] = useState(false);

  async function loadAuth() {
    setLoading(true);
    setLoadError("");

    try {
      const response = await fetch("/api/auth/status", { cache: "no-store" });
      const data = await readJson(response);
      if (!response.ok) {
        throw new Error(data.error ?? data.details ?? "Não foi possível carregar autenticação.");
      }
      setCurrentUser(data.user);
      setNeedsSetup(Boolean(data.needsSetup));

      if (data.user && !data.user.forcePasswordChange) {
        await loadData(false);
      } else {
        setBusinesses([]);
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Erro ao carregar autenticação.");
    } finally {
      setLoading(false);
    }
  }

  async function loadData(showLoader = true) {
    if (showLoader) {
      setLoading(true);
    }
    setLoadError("");

    try {
      const response = await fetch("/api/data", { cache: "no-store" });

      if (!response.ok) {
        if (response.status === 401) {
          setCurrentUser(null);
          setBusinesses([]);
          return;
        }
        const data = await readJson(response);
        const details = data?.details ? ` ${data.details}` : "";
        throw new Error(`Não foi possível carregar os dados.${details}`);
      }

      const data = await readJson(response);
      setBusinesses(data.businesses);
      if (data.user) setCurrentUser(data.user);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Erro ao carregar o app.");
    } finally {
      if (showLoader) setLoading(false);
    }
  }

  useEffect(() => {
    loadAuth();
  }, []);

  useEffect(() => {
    try {
      const storedTypes = JSON.parse(window.localStorage.getItem(customVideoTypesKey) ?? "[]");
      if (storedTypes && typeof storedTypes === "object" && !Array.isArray(storedTypes)) {
        setVideoTypesByBusiness(storedTypes);
      }
    } catch {
      setVideoTypesByBusiness({});
    }
  }, []);

  const business = businesses.find((item) => item.id === businessId) ?? businesses[0];
  const product = business?.products.find((item) => item.id === productId);
  const favoriteGroups = useMemo(() => normalizeFavoriteGroups(business?.favoriteGroups), [business?.favoriteGroups]);
  const selectedFavoriteGroup = favoriteGroups.find((item) => sameText(item, favoriteGroupName)) ?? favoriteGroups[0] ?? defaultFavoriteGroups[0];
  const totalProducts = businesses.reduce((sum, item) => sum + item.products.length, 0);
  const totalPrompts = businesses.reduce((sum, item) => sum + item.products.reduce((productSum, current) => productSum + current.prompts.length, 0), 0);
  const totalVideos = businesses.reduce(
    (sum, item) =>
      sum +
      item.products.reduce((productSum, current) => productSum + current.prompts.filter((prompt) => prompt.category === "Video").length, 0),
    0
  );

  const businessVideoTypes = useMemo(() => {
    if (!business) return defaultVideoTypes;
    if (Object.prototype.hasOwnProperty.call(videoTypesByBusiness, business.id)) {
      return videoTypesByBusiness[business.id] ?? [];
    }
    return defaultVideoTypes;
  }, [business, videoTypesByBusiness]);

  const videoTypeOptions = useMemo(() => {
    const promptTypes =
      business?.products
        .flatMap((item) => item.prompts)
        .filter((prompt) => prompt.category === "Video")
        .map((prompt) => (prompt.takeType === "varios takes" ? "+de 3 takes" : prompt.takeType ?? defaultVideoTypes[0])) ?? [];

    return [...new Set([...businessVideoTypes, ...promptTypes].filter(Boolean))];
  }, [business, businessVideoTypes]);

  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    return business?.products.filter((item) => {
      const matchesMode = productPickerMode === "all" || productIsInFavoriteGroup(item, productPickerMode);
      return matchesMode && item.name.toLowerCase().includes(query);
    }) ?? [];
  }, [business, productSearch, productPickerMode]);

  const favoriteGroupCount = (group: string) => business?.products.filter((item) => productIsInFavoriteGroup(item, group)).length ?? 0;

  const prompts = useMemo(() => {
    return (
      product?.prompts.filter((prompt) => {
        const haystack = `${prompt.title} ${prompt.description} ${getPromptChips(prompt).join(" ")} ${prompt.template}`.toLowerCase();
        const matchesCategory = prompt.category === category;
        const matchesTake = category !== "Video" || matchesTakeType(prompt.takeType, videoTakeType);
        return matchesCategory && matchesTake && haystack.includes(search.toLowerCase());
      }) ?? []
    );
  }, [product, category, videoTakeType, search]);

  const promptGroups = useMemo(() => {
    const groups = prompts.reduce<Record<string, Prompt[]>>((acc, prompt) => {
      const group = scriptGroupForPrompt(prompt);
      acc[group] = acc[group] ? [...acc[group], prompt] : [prompt];
      return acc;
    }, {});

    return Object.entries(groups)
      .sort(([left], [right]) => sortScriptGroups(left, right))
      .map(([scriptGroup, groupPrompts]) => ({
        scriptGroup,
        prompts: groupPrompts.sort((left, right) => takeOrderForPrompt(left) - takeOrderForPrompt(right) || left.title.localeCompare(right.title, "pt-BR"))
      }));
  }, [prompts]);

  useEffect(() => {
    if (!business && businesses.length) setBusinessId(businesses[0].id);
    if (business && !businessId) setBusinessId(business.id);
    if (business && (!product || !business.products.some((item) => item.id === productId))) {
      setProductId(firstProductForGroup(business, productPickerMode)?.id ?? "");
    }
  }, [business, businessId, businesses, product, productId, productPickerMode]);

  useEffect(() => {
    if (!favoriteGroups.some((item) => sameText(item, favoriteGroupName))) {
      setFavoriteGroupName(favoriteGroups[0]);
    }
    if (productPickerMode !== "all" && !favoriteGroups.some((item) => sameText(item, productPickerMode))) {
      setProductPickerMode("all");
    }
  }, [favoriteGroupName, favoriteGroups, productPickerMode]);

  useEffect(() => {
    if (category === "Video" && videoTypeOptions.length && !videoTypeOptions.includes(videoTakeType)) {
      setVideoTakeType(videoTypeOptions[0]);
    }
  }, [category, videoTakeType, videoTypeOptions]);

  useEffect(() => {
    setProductDescriptionDraft(product?.description ?? "");
  }, [product?.id, product?.description]);

  useEffect(() => {
    setSpeechGenerationIndex(0);
  }, [draft?.id]);

  useEffect(() => {
    if (prompts.length && !prompts.some((prompt) => prompt.id === promptId)) {
      setPromptId(prompts[0].id);
    }

    if (!prompts.length) {
      setPromptId("");
    }
  }, [promptId, prompts]);

  function closeEditor() {
    setEditorOpen(false);
    setDraft(null);
  }

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 1800);
  }

  async function copyPrompt(prompt: Prompt) {
    await navigator.clipboard.writeText(buildPromptOutput(prompt));
    setCopiedPromptId(prompt.id);
    showToast("Prompt copiado");
  }

  async function createBusiness() {
    const name = window.prompt("Nome do negócio", "Novo negócio")?.trim();
    if (!name) return;

    const niche = window.prompt("Nicho / descrição", "TikTok Shop")?.trim() || "TikTok Shop";
    const response = await fetch("/api/businesses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, niche })
    });
    const data = await readJson(response);

    await loadData();
    setBusinessId(data.business.id);
    setProductId(data.business.products[0]?.id ?? "");
    setView("library");
    closeEditor();
    showToast("Negócio criado");
  }

  async function editBusiness() {
    if (!business) return;
    const name = window.prompt("Nome do negócio", business.name)?.trim();
    if (!name) return;

    const niche = window.prompt("Nicho / descrição", business.niche)?.trim() || business.niche;
    await fetch(`/api/businesses/${business.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, niche })
    });

    await loadData();
    showToast("Negócio atualizado");
  }

  async function deleteBusiness() {
    if (!business) return;
    if (!window.confirm(`Excluir o negócio "${business.name}" e todos os produtos/prompts dele?`)) return;

    await fetch(`/api/businesses/${business.id}`, { method: "DELETE" });
    setBusinessId("");
    setProductId("");
    closeEditor();
    await loadData();
    showToast("Negócio excluído");
  }

  async function createProduct() {
    if (!business) return;
    const name = window.prompt("Nome do produto", "Novo produto")?.trim();
    if (!name) return;

    const response = await fetch("/api/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, businessId: business.id })
    });
    const data = await readJson(response);

    await loadData();
    setProductId(data.product.id);
    closeEditor();
    showToast("Produto criado");
  }

  async function duplicateProduct() {
    if (!product) return;
    const response = await fetch(`/api/products/${product.id}/duplicate`, { method: "POST" });
    const data = await readJson(response);
    await loadData();
    setProductId(data.product.id);
    closeEditor();
    showToast("Produto duplicado");
  }

  async function copyProductToBusiness(targetBusiness: Business) {
    if (!business || !product) return;

    const response = await fetch(`/api/products/${product.id}/copy-to-business`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId: targetBusiness.id })
    });
    const data = await readJson(response);

    if (!response.ok) {
      showToast(data.error ?? "Não foi possível copiar o produto");
      return;
    }

    await loadData();
    setCopyStoreOpen(false);
    closeEditor();
    showToast(`Produto copiado para ${targetBusiness.name}`);
  }

  function openCopyStoreModal() {
    if (!product) return;
    if (businesses.filter((item) => item.id !== business?.id).length <= 0) {
      showToast("Crie outra loja para copiar este produto");
      return;
    }
    setCopyStoreOpen(true);
  }

  async function deleteProduct() {
    if (!product) return;
    if (!window.confirm(`Excluir o produto "${product.name}" e todos os prompts dele?`)) return;

    await fetch(`/api/products/${product.id}`, { method: "DELETE" });
    setProductId("");
    closeEditor();
    await loadData();
    showToast("Produto excluído");
  }

  async function renameProduct(name: string) {
    if (!product) return;
    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business?.id
          ? { ...biz, products: biz.products.map((item) => (item.id === product.id ? { ...item, name } : item)) }
          : biz
      )
    );
    await fetch(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
  }

  async function updateProductDescription(description: string) {
    if (!product) return;
    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business?.id
          ? { ...biz, products: biz.products.map((item) => (item.id === product.id ? { ...item, description } : item)) }
          : biz
      )
    );
    await fetch(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description })
    });
  }

  async function updateProductCopyColor(copyColor: string) {
    if (!product) return;
    const normalizedColor = copyColor.trim();

    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business?.id
          ? { ...biz, products: biz.products.map((item) => (item.id === product.id ? { ...item, copyColor: normalizedColor } : item)) }
          : biz
      )
    );

    const response = await fetch(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ copyColor: normalizedColor })
    });
    const data = await readJson(response);

    if (!response.ok) {
      await loadData();
      showToast(data.error ?? "Não foi possível salvar a cor");
      return;
    }

    setCopyColorModalOpen(false);
    showToast(normalizedColor ? `Cor da copy: ${normalizedColor}` : "Cor da copy removida");
  }

  async function updateProductImage(file?: File) {
    if (!product || !file) return;

    const imageUrl = await resizeProductImage(file);
    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business?.id
          ? { ...biz, products: biz.products.map((item) => (item.id === product.id ? { ...item, imageUrl } : item)) }
          : biz
      )
    );

    await fetch(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrl })
    });
    showToast("Foto do produto salva");
  }

  async function saveFavoriteGroups(groups: string[]) {
    if (!business) return;
    const favoriteGroups = normalizeFavoriteGroups(groups);
    setBusinesses((current) =>
      current.map((biz) => (biz.id === business.id ? { ...biz, favoriteGroups } : biz))
    );
    await fetch(`/api/businesses/${business.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favoriteGroups })
    });
  }

  async function createFavoriteGroup() {
    if (!business) return;
    const name = window.prompt("Nome do grupo de favoritos", "Mês")?.trim();
    if (!name) return;
    if (favoriteGroups.some((item) => sameText(item, name))) {
      setFavoriteGroupName(favoriteGroups.find((item) => sameText(item, name)) ?? name);
      setProductPickerMode(name);
      return;
    }

    await saveFavoriteGroups([...favoriteGroups, name]);
    setFavoriteGroupName(name);
    setProductPickerMode(name);
    showToast("Grupo criado");
  }

  async function editFavoriteGroup() {
    if (!business || !selectedFavoriteGroup) return;
    const name = window.prompt("Editar grupo de favoritos", selectedFavoriteGroup)?.trim();
    if (!name || sameText(name, selectedFavoriteGroup)) return;
    if (favoriteGroups.some((item) => sameText(item, name) && !sameText(item, selectedFavoriteGroup))) {
      showToast("Este grupo já existe");
      return;
    }

    const nextGroups = favoriteGroups.map((item) => (sameText(item, selectedFavoriteGroup) ? name : item));
    await saveFavoriteGroups(nextGroups);

    const productsToUpdate = business.products.filter((item) => productIsInFavoriteGroup(item, selectedFavoriteGroup));
    await Promise.all(
      productsToUpdate.map((item) =>
        fetch(`/api/products/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favoriteGroup: name, weeklyFocus: sameText(name, "Semana") })
        })
      )
    );

    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business.id
          ? {
              ...biz,
              products: biz.products.map((item) =>
                productIsInFavoriteGroup(item, selectedFavoriteGroup)
                  ? { ...item, favoriteGroup: name, weeklyFocus: sameText(name, "Semana") }
                  : item
              )
            }
          : biz
      )
    );
    setFavoriteGroupName(name);
    setProductPickerMode(name);
    showToast("Grupo atualizado");
  }

  async function deleteFavoriteGroup() {
    if (!business || !selectedFavoriteGroup) return;
    if (favoriteGroups.length <= 1) {
      showToast("Mantenha pelo menos um grupo");
      return;
    }
    if (!window.confirm(`Excluir o grupo "${selectedFavoriteGroup}"? Os produtos dele voltam para Todos.`)) return;

    const nextGroups = favoriteGroups.filter((item) => !sameText(item, selectedFavoriteGroup));
    await saveFavoriteGroups(nextGroups);

    const productsToUpdate = business.products.filter((item) => productIsInFavoriteGroup(item, selectedFavoriteGroup));
    await Promise.all(
      productsToUpdate.map((item) =>
        fetch(`/api/products/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favoriteGroup: "", weeklyFocus: false })
        })
      )
    );

    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === business.id
          ? {
              ...biz,
              products: biz.products.map((item) =>
                productIsInFavoriteGroup(item, selectedFavoriteGroup) ? { ...item, favoriteGroup: null, weeklyFocus: false } : item
              )
            }
          : biz
      )
    );
    setFavoriteGroupName(nextGroups[0]);
    setProductPickerMode("all");
    showToast("Grupo excluído");
  }

  async function toggleProductFavoriteGroup(targetProduct = product) {
    if (!targetProduct) return;
    const isActive = productIsInFavoriteGroup(targetProduct, selectedFavoriteGroup);
    const favoriteGroup = isActive ? "" : selectedFavoriteGroup;
    const weeklyFocus = sameText(favoriteGroup, "Semana");
    setBusinesses((current) =>
      current.map((biz) =>
        biz.id === targetProduct.businessId
          ? {
              ...biz,
              products: biz.products.map((item) =>
                item.id === targetProduct.id ? { ...item, favoriteGroup: favoriteGroup || null, weeklyFocus } : item
              )
            }
          : biz
      )
    );

    await fetch(`/api/products/${targetProduct.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favoriteGroup, weeklyFocus })
    });
    showToast(favoriteGroup ? `Produto adicionado em ${favoriteGroup}` : "Produto removido dos favoritos");
  }

  function saveBusinessVideoTypes(types: string[]) {
    if (!business) return;
    const uniqueTypes = [...new Set(types.filter(Boolean))];
    const nextTypesByBusiness = { ...videoTypesByBusiness, [business.id]: uniqueTypes };
    setVideoTypesByBusiness(nextTypesByBusiness);
    window.localStorage.setItem(customVideoTypesKey, JSON.stringify(nextTypesByBusiness));
  }

  function createVideoType() {
    if (!business) return;
    const name = window.prompt("Nome do tipo de vídeo", "Novo tipo")?.trim();
    if (!name) return;

    const exists = videoTypeOptions.some((item) => sameText(item, name));
    if (exists) {
      setVideoTakeType(videoTypeOptions.find((item) => sameText(item, name)) ?? name);
      return;
    }

    saveBusinessVideoTypes([...businessVideoTypes, name]);
    setVideoTakeType(name);
    closeEditor();
    showToast("Tipo de vídeo criado");
  }

  async function editVideoType() {
    if (!business || !videoTakeType) return;

    const name = window.prompt("Editar tipo de vídeo", videoTakeType)?.trim();
    if (!name || name === videoTakeType) return;

    const exists = videoTypeOptions.some((item) => sameText(item, name) && !sameText(item, videoTakeType));
    if (exists) {
      showToast("Este tipo de vídeo já existe");
      return;
    }

    const nextTypes = businessVideoTypes.map((item) => (sameText(item, videoTakeType) ? name : item));
    const finalTypes = nextTypes.some((item) => sameText(item, name)) ? nextTypes : [...nextTypes, name];
    saveBusinessVideoTypes(finalTypes);

    const promptsToUpdate = business.products
      .flatMap((item) => item.prompts)
      .filter((prompt) => prompt.category === "Video" && matchesTakeType(prompt.takeType, videoTakeType));
    await Promise.all(
      promptsToUpdate.map((prompt) =>
        fetch(`/api/prompts/${prompt.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...prompt, takeType: name })
        })
      )
    );

    setVideoTakeType(name);
    closeEditor();
    await loadData();
    showToast("Tipo de vídeo atualizado");
  }

  async function deleteVideoType() {
    if (!business || !videoTakeType) return;
    if (videoTypeOptions.length <= 1) {
      showToast("Mantenha pelo menos um tipo de vídeo");
      return;
    }

    const fallbackType = videoTypeOptions.find((item) => !sameText(item, videoTakeType)) ?? defaultVideoTypes[0];
    if (!window.confirm(`Excluir o tipo "${takeTypeLabel(videoTakeType)}"? Os prompts deste tipo serao movidos para "${takeTypeLabel(fallbackType)}".`)) return;

    saveBusinessVideoTypes(businessVideoTypes.filter((item) => !sameText(item, videoTakeType)));

    const promptsToUpdate = business.products
      .flatMap((item) => item.prompts)
      .filter((prompt) => prompt.category === "Video" && matchesTakeType(prompt.takeType, videoTakeType));
    await Promise.all(
      promptsToUpdate.map((prompt) =>
        fetch(`/api/prompts/${prompt.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...prompt, takeType: fallbackType })
        })
      )
    );

    setVideoTakeType(fallbackType);
    closeEditor();
    await loadData();
    showToast("Tipo de vídeo excluído");
  }

  async function createPrompt() {
    if (!business || !product) return;
    const nextScriptNumber = promptGroups.length + 1;

    const response = await fetch("/api/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
        businessId: business.id,
        productId: product.id,
        category,
        takeType: category === "Video" ? videoTakeType : defaultVideoTypes[0],
        scriptGroup: category === "Video" ? `Video ${nextScriptNumber}` : null,
        takeOrder: 1
      })
    });
    const data = await readJson(response);

    await loadData();
    setPromptId(data.prompt.id);
    setDraft(normalizePromptForEditor(data.prompt));
    setEditorOpen(true);
    showToast("Prompt criado");
  }

  async function savePrompt() {
    if (!draft) return;
    const templateSpeechLines = draft.category === "Video" ? resolveSpeechLinesFromTemplate(draft.template, draft.speechLines) : draft.speechLines;
    const draftWithSyncedSpeech = draft.category === "Video" ? { ...draft, speechLines: templateSpeechLines } : draft;
    const parsedGroup = draft.category === "Video" ? parseScriptGroupInput(draft.scriptGroup ?? "", draft.takeOrder) : null;
    const payload = parsedGroup
      ? { ...draftWithSyncedSpeech, scriptGroup: parsedGroup.scriptGroup, takeOrder: parsedGroup.takeOrder }
      : draftWithSyncedSpeech;
    const response = await fetch(`/api/prompts/${draft.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await readJson(response);

    setPromptId(data.prompt.id);
    await loadData();
    closeEditor();
    showToast("Edição salva");
  }

  async function generateSpeech() {
    if (!draft || draft.category !== "Video") return;

    setGeneratingSpeech(true);
    try {
      const response = await fetch("/api/ai/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          promptId: draft.id,
          speechLines: draft.speechLines,
          speechRole: inferSpeechRole(draft),
          generationIndex: speechGenerationIndex
        })
      });
      const data = await readJson(response);

      if (!response.ok) {
        showToast(data.error ?? "Não foi possível gerar a fala");
        return;
      }

      const speechLines = data.speechLines?.length ? data.speechLines : [data.speech].filter(Boolean);
      setDraft({
        ...draft,
        speechLines,
        template: syncSpeechSection(draft.template, speechLines)
      });
      setSpeechGenerationIndex((current) => current + 1);
      showToast("Fala gerada. Revise e salve.");
    } finally {
      setGeneratingSpeech(false);
    }
  }

  async function generateVideoSpeechPreview(
    scriptGroup: string,
    groupPrompts: Prompt[],
    partCount: number,
    avoidSpeeches: string[] = [],
    generationIndex = 0
  ) {
    const selectedPrompts = [...groupPrompts]
      .sort((left, right) => takeOrderForPrompt(left) - takeOrderForPrompt(right))
      .slice(0, partCount);
    if (selectedPrompts.length !== partCount) {
      showToast(`Este vídeo precisa ter pelo menos ${partCount} cards.`);
      return;
    }

    setGeneratingVideoSpeechGroup(scriptGroup);
    try {
      const response = await fetch("/api/ai/video-speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptIds: selectedPrompts.map((prompt) => prompt.id), partCount, avoidSpeeches, generationIndex })
      });
      const data = await readJson(response);

      if (!response.ok) {
        showToast(data.error ?? "Não foi possível gerar as falas do vídeo");
        return;
      }

      const promptById = new Map(selectedPrompts.map((prompt) => [prompt.id, prompt]));
      setVideoSpeechPreview({
        scriptGroup,
        promptIds: selectedPrompts.map((prompt) => prompt.id),
        partCount,
        generationIndex,
        strategy: data.strategy ?? null,
        avoidSpeeches: [...avoidSpeeches, ...data.items.map((item: { speech: string }) => item.speech).filter(Boolean)].slice(-24),
        items: data.items.map((item: { promptId: string; speech: string }, index: number) => {
          const prompt = promptById.get(item.promptId);
          return {
            promptId: item.promptId,
            title: prompt?.title ?? "Parte",
            role: speechRoleForSelectedFormat(index, partCount),
            takeOrder: index + 1,
            speech: item.speech
          };
        })
      });
      showToast("Prévia gerada");
    } finally {
      setGeneratingVideoSpeechGroup("");
    }
  }

  function updateVideoSpeechPreviewItem(promptId: string, speech: string) {
    setVideoSpeechPreview((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) => (item.promptId === promptId ? { ...item, speech } : item))
          }
        : current
    );
  }

  async function regenerateCurrentVideoSpeechPreview() {
    if (!videoSpeechPreview) return;
    const groupPrompts = prompts.filter((prompt) => videoSpeechPreview.promptIds.includes(prompt.id));
    const currentSpeeches = videoSpeechPreview.items.map((item) => item.speech).filter(Boolean);
    await generateVideoSpeechPreview(
      videoSpeechPreview.scriptGroup,
      groupPrompts,
      videoSpeechPreview.partCount,
      [...videoSpeechPreview.avoidSpeeches, ...currentSpeeches],
      videoSpeechPreview.generationIndex + 1
    );
  }

  async function applyVideoSpeechPreview() {
    if (!videoSpeechPreview) return;

    const itemById = new Map(videoSpeechPreview.items.map((item) => [item.promptId, item]));
    const promptsToUpdate = prompts.filter((prompt) => itemById.has(prompt.id));

    await Promise.all(
      promptsToUpdate.map((prompt) => {
        const item = itemById.get(prompt.id);
        const speechLines = item?.speech ? [item.speech] : prompt.speechLines;
        return fetch(`/api/prompts/${prompt.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...prompt,
            speechLines,
            template: syncSpeechSection(prompt.template, speechLines)
          })
        });
      })
    );

    setVideoSpeechPreview(null);
    closeEditor();
    await loadData();
    showToast(`Falas aplicadas: vídeo de ${videoSpeechPreview.partCount * 8}s`);
  }

  async function moveVideoPrompt(promptToMoveId: string, targetGroup: string, targetPromptId?: string) {
    if (!promptToMoveId || promptToMoveId === targetPromptId) return;

    const movingPrompt = prompts.find((prompt) => prompt.id === promptToMoveId);
    if (!movingPrompt || movingPrompt.category !== "Video") return;

    const sourceGroup = scriptGroupLabel(scriptGroupForPrompt(movingPrompt));
    const destinationGroup = scriptGroupLabel(targetGroup);
    const sourceItems = prompts.filter((prompt) => scriptGroupLabel(scriptGroupForPrompt(prompt)) === sourceGroup && prompt.id !== promptToMoveId);
    const destinationItems =
      sourceGroup === destinationGroup
        ? sourceItems
        : prompts.filter((prompt) => scriptGroupLabel(scriptGroupForPrompt(prompt)) === destinationGroup);
    const targetIndex = targetPromptId ? destinationItems.findIndex((prompt) => prompt.id === targetPromptId) : destinationItems.length;
    const insertIndex = targetIndex >= 0 ? targetIndex : destinationItems.length;
    const reorderedDestination = [...destinationItems.slice(0, insertIndex), movingPrompt, ...destinationItems.slice(insertIndex)];
    const updates: Array<Promise<Response>> = [];

    const queueUpdate = (prompt: Prompt, scriptGroup: string, takeOrder: number) => {
      const currentGroup = scriptGroupLabel(scriptGroupForPrompt(prompt));
      const currentOrder = takeOrderForPrompt(prompt);
      if (currentGroup === scriptGroup && currentOrder === takeOrder) return;

      updates.push(
        fetch(`/api/prompts/${prompt.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...prompt, scriptGroup, takeOrder })
        })
      );
    };

    if (sourceGroup !== destinationGroup) {
      sourceItems.forEach((prompt, index) => queueUpdate(prompt, sourceGroup, index + 1));
    }

    reorderedDestination.forEach((prompt, index) => queueUpdate(prompt, destinationGroup, index + 1));

    if (!updates.length) return;

    await Promise.all(updates);
    setDraggedPromptId("");
    if (draft?.id === promptToMoveId) closeEditor();
    await loadData();
    showToast("Ordem atualizada");
  }

  async function duplicatePrompt(prompt: Prompt) {
    const response = await fetch(`/api/prompts/${prompt.id}/duplicate`, { method: "POST" });
    const data = await readJson(response);
    await loadData();
    setPromptId(data.prompt.id);
    setDraft(normalizePromptForEditor(data.prompt));
    setEditorOpen(true);
    showToast("Prompt duplicado");
  }

  async function deletePrompt(prompt: Prompt) {
    if (!window.confirm(`Excluir o prompt "${prompt.title}"?`)) return;

    await fetch(`/api/prompts/${prompt.id}`, { method: "DELETE" });
    if (draft?.id === prompt.id) closeEditor();
    await loadData();
    showToast("Prompt excluído");
  }

  async function duplicateScriptGroup(scriptGroup: string, groupPrompts: Prompt[]) {
    if (!business || !product) return;
    const response = await fetch("/api/prompts/group-duplicate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businessId: business.id,
        productId: product.id,
        scriptGroup,
        takeType: videoTakeType,
        promptIds: groupPrompts.map((prompt) => prompt.id)
      })
    });
    const data = await readJson(response);

    if (!response.ok) {
      showToast(data.error ?? "Nao foi possivel duplicar o video");
      return;
    }

    await loadData();
    showToast("Video duplicado");
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoadError("");

    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: authEmail, password: authPassword, name: authName })
    });
    const data = await readJson(response);

    if (!response.ok) {
      const details = data.details ? ` ${data.details}` : "";
      setLoadError(`${data.error ?? "Não foi possível entrar."}${details}`);
      return;
    }

    setCurrentUser(data.user);
    setNeedsSetup(false);
    setAuthPassword("");
    setAuthName("");

    if (data.user.forcePasswordChange) {
      setView("password");
      setBusinesses([]);
    } else {
      await loadData();
      setView("home");
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setCurrentUser(null);
    setBusinesses([]);
    setBusinessId("");
    setProductId("");
    setView("home");
    closeEditor();
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoadError("");

    const response = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await readJson(response);

    if (!response.ok) {
      setLoadError(data?.error ?? "Não foi possível trocar a senha.");
      return;
    }

    setCurrentPassword("");
    setNewPassword("");
    await loadAuth();
    setView("home");
    showToast("Senha atualizada");
  }

  async function loadAdminUsers() {
    const response = await fetch("/api/admin/users", { cache: "no-store" });
    if (!response.ok) return;
    const data = await readJson(response);
    setAdminUsers(data.users);
  }

  async function loadAiUsage() {
    const response = await fetch("/api/admin/ai-usage", { cache: "no-store" });
    if (!response.ok) return;
    const data = await readJson(response);
    setAiUsage(data);
  }

  async function openAdmin() {
    setView("admin");
    closeEditor();
    await Promise.all([loadAdminUsers(), loadAiUsage()]);
  }

  function openBusiness(businessItem: Business) {
    const groups = normalizeFavoriteGroups(businessItem.favoriteGroups);
    const firstGroupWithProducts = groups.find((group) => businessItem.products.some((item) => productIsInFavoriteGroup(item, group)));
    const initialGroup = firstGroupWithProducts ?? "all";
    const initialProduct = firstProductForGroup(businessItem, initialGroup);

    setBusinessId(businessItem.id);
    setProductId(initialProduct?.id ?? "");
    setCategory("Imagem");
    setVideoTakeType(defaultVideoTypes[0]);
    setProductPickerOpen(true);
    setProductPickerMode(initialGroup);
    setFavoriteGroupName(firstGroupWithProducts ?? groups[0] ?? defaultFavoriteGroups[0]);
    setProductSearch("");
    setView("library");
    closeEditor();
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setGeneratedAccess("");

    const response = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: newUserEmail, name: newUserName, phone: newUserPhone, plan: newUserPlan })
    });
    const data = await readJson(response);

    if (!response.ok) {
      setGeneratedAccess(data.error ?? "Não foi possível criar o usuário.");
      return;
    }

    setGeneratedAccess(`Login: ${data.user.email}\nSenha temporária: ${data.temporaryPassword}\nLink: ${data.loginUrl}`);
    setNewUserEmail("");
    setNewUserName("");
    setNewUserPhone("");
    setNewUserPlan("");
    await loadAdminUsers();
  }

  async function resetUserPassword(userId: string) {
    const response = await fetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset-password" })
    });
    const data = await readJson(response);
    setGeneratedAccess(`Login: ${data.user.email}\nSenha temporária: ${data.temporaryPassword}\nLink: ${data.loginUrl}`);
    await loadAdminUsers();
  }

  async function editAdminUser(user: AdminUser) {
    const name = window.prompt("Nome do usuario", user.name)?.trim();
    if (!name) return;

    const email = window.prompt("Email do usuario", user.email)?.trim();
    if (!email) return;

    const plan = window.prompt("Plano (mensal, trimestral ou semestral)", user.plan ?? "mensal")?.trim();
    if (!plan) return;

    const expiresAt = window.prompt("Vencimento (AAAA-MM-DD)", toDateInput(user.expiresAt))?.trim();
    if (!expiresAt) return;

    const response = await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, plan, expiresAt })
    });
    const data = await readJson(response);

    if (!response.ok) {
      setGeneratedAccess(data.error ?? "Não foi possível editar o usuário.");
      return;
    }

    await loadAdminUsers();
    showToast("Usuário atualizado");
  }

  async function deleteAdminUser(user: AdminUser) {
    if (!window.confirm(`Excluir o usuário "${user.email}"? Os negócios dele também serão excluídos.`)) return;

    const response = await fetch(`/api/admin/users/${user.id}`, { method: "DELETE" });
    const data = await readJson(response);

    if (!response.ok) {
      setGeneratedAccess(data.error ?? "Não foi possível excluir o usuário.");
      return;
    }

    await loadAdminUsers();
    showToast("Usuário excluído");
  }

  async function toggleUserStatus(user: AdminUser) {
    await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: user.status === "ACTIVE" ? "BLOCKED" : "ACTIVE" })
    });
    await loadAdminUsers();
  }

  function renderPromptCard(prompt: Prompt, targetGroup?: string) {
    const isVideoCard = prompt.category === "Video" && Boolean(targetGroup);
    const handleDragOver = (event: DragEvent<HTMLElement>) => {
      if (!isVideoCard || !draggedPromptId) return;
      event.preventDefault();
    };
    const handleDrop = async (event: DragEvent<HTMLElement>) => {
      if (!isVideoCard || !draggedPromptId || !targetGroup) return;
      event.preventDefault();
      event.stopPropagation();
      await moveVideoPrompt(draggedPromptId, targetGroup, prompt.id);
    };

    return (
      <article
        className={`prompt-card ${isVideoCard ? "video-card" : ""} ${prompt.id === promptId ? "active" : ""} ${prompt.id === copiedPromptId ? "copied" : ""} ${prompt.id === draggedPromptId ? "dragging" : ""}`}
        draggable={isVideoCard}
        key={prompt.id}
        onDragEnd={() => setDraggedPromptId("")}
        onDragOver={handleDragOver}
        onDragStart={(event) => {
          if (!isVideoCard) return;
          setDraggedPromptId(prompt.id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", prompt.id);
        }}
        onDrop={handleDrop}
      >
        <div className="prompt-top">
          <span className="thumb" style={{ background: prompt.thumb ?? undefined }} />
          <span>
            <h3>{prompt.title}</h3>
            {!isVideoCard && <p>{prompt.description}</p>}
          </span>
        </div>
        <div className="chips">
          {!isVideoCard &&
            getPromptChips(prompt).map((chip) => (
              <span className="chip" key={chip}>
                {chip}
              </span>
            ))}
          {isVideoCard && <span className="chip strong-chip">{`${scriptGroupLabel(scriptGroupForPrompt(prompt))} - Parte ${takeOrderForPrompt(prompt)}`}</span>}
        </div>
        <div className={`prompt-actions ${isVideoCard ? "video-actions" : ""}`}>
          <button className="prompt-action copy" onClick={() => copyPrompt(prompt)} title="Copia o prompt pronto para colar na ferramenta de IA.">
            Copiar
          </button>
          <button
            className="prompt-action"
            title="Abre o card para alterar nome, fala, ordem, tipo de video e prompt completo."
            onClick={() => {
              setPromptId(prompt.id);
              setDraft(normalizePromptForEditor({ ...structuredClone(prompt), scriptGroup: scriptGroupLabel(scriptGroupForPrompt(prompt)), takeOrder: takeOrderForPrompt(prompt) }));
              setEditorOpen(true);
            }}
          >
            Editar
          </button>
          {!isVideoCard && (
            <button className="prompt-action" onClick={() => duplicatePrompt(prompt)} title="Cria uma copia deste card para voce adaptar uma nova variacao.">
              Duplicar
            </button>
          )}
          <button className="prompt-action danger" onClick={() => deletePrompt(prompt)} title="Remove este card da biblioteca.">
            Excluir
          </button>
          <HelpDot
            text={
              isVideoCard
                ? "Menu do card:\nCopiar envia o prompt para a area de transferencia.\nEditar abre os campos de ajuste.\nEm videos, arraste o card para mudar de video ou alterar a ordem das partes.\nExcluir remove o card."
                : "Menu do card:\nCopiar envia o prompt para a area de transferencia.\nEditar abre os campos de ajuste.\nDuplicar cria uma variacao reaproveitando o prompt.\nExcluir remove o card."
            }
          />
        </div>
      </article>
    );
  }

  if (loading) return <main className="center">Carregando TikPrompt Studio...</main>;

  if (!currentUser) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <div className="mark">TP</div>
          <h1 className="auth-title">
            {needsSetup ? (
              "Criar admin inicial"
            ) : (
              <>
                <span>Entrar no</span>
                <span>TikPrompt Studio</span>
              </>
            )}
          </h1>
          <p>
            {needsSetup
              ? "Cadastre seu primeiro acesso administrativo. Depois disso, novos usuários entram pelo painel ou webhook."
              : "Acesse sua biblioteca com email e senha."}
          </p>
          <form className="auth-form" onSubmit={login}>
            {needsSetup && (
              <label className="field">
                <span className="field-label">Seu nome</span>
                <input value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="Ex: Teo" />
              </label>
            )}
            <label className="field">
              <span className="field-label">Email</span>
              <input value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="voce@email.com" type="email" />
            </label>
            <label className="field">
              <span className="field-label">Senha</span>
              <input value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder="Senha" type="password" />
            </label>
            {loadError && <p className="form-error">{loadError}</p>}
            <button className="primary" type="submit">
              {needsSetup ? "Criar admin e entrar" : "Entrar"}
            </button>
            {!needsSetup && (
              <div className="auth-link-row">
                <a href="/renovar">Renove aqui</a>
                <a href="/landing#pacotes">Contrate um pacote</a>
              </div>
            )}
          </form>
        </section>
      </main>
    );
  }

  if (currentUser.forcePasswordChange || view === "password") {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <div className="mark">TP</div>
          <h1>Trocar senha</h1>
          <p>{currentUser.forcePasswordChange ? "Este é seu primeiro acesso. Crie uma senha nova para continuar." : "Atualize sua senha de acesso."}</p>
          <form className="auth-form" onSubmit={changePassword}>
            {!currentUser.forcePasswordChange && (
              <label className="field">
                <span className="field-label">Senha atual</span>
                <input value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} type="password" />
              </label>
            )}
            <label className="field">
              <span className="field-label">Nova senha</span>
              <input value={newPassword} onChange={(event) => setNewPassword(event.target.value)} type="password" minLength={8} />
            </label>
            {loadError && <p className="form-error">{loadError}</p>}
            <div className="auth-actions">
              {!currentUser.forcePasswordChange && (
                <button className="secondary" type="button" onClick={() => setView("home")}>
                  Cancelar
                </button>
              )}
              <button className="primary" type="submit">
                Salvar senha
              </button>
            </div>
          </form>
        </section>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="center">
        <h1>TikPrompt Studio</h1>
        <p>{loadError}</p>
        <button className="primary" onClick={() => loadData()}>
          Tentar novamente
        </button>
      </main>
    );
  }

  if (!business) {
    return (
      <main className="center">
        <h1>TikPrompt Studio</h1>
        <p>Banco vazio. Crie dados iniciais ou comece um negócio do zero.</p>
        <div className="center-actions">
          <button
            className="secondary"
            onClick={async () => {
              await fetch("/api/seed", { method: "POST" });
              await loadData();
            }}
          >
            Criar dados iniciais
          </button>
          <button className="primary" onClick={createBusiness}>
            Criar negócio
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className={`app ${sidebarHidden ? "sidebar-hidden" : ""}`}>
      <button className="sidebar-toggle" onClick={() => setSidebarHidden((current) => !current)} type="button">
        {sidebarHidden ? "Mostrar menu" : "Esconder menu"}
      </button>

      <aside className="sidebar">
        <button className="brand" onClick={() => setView("home")}>
          <div className="mark">TP</div>
          <div>
            <strong>TikPrompt Studio</strong>
            <span>Biblioteca de prompts</span>
          </div>
        </button>

        <section className="user-box">
          <strong>{currentUser.name}</strong>
          <span>{currentUser.email}</span>
          <span className={`subscription-pill ${subscriptionInfo(currentUser).tone}`}>{subscriptionInfo(currentUser).label}</span>
          <div className="user-actions">
            {currentUser.role === "ADMIN" && (
              <button onClick={openAdmin}>
                Admin
              </button>
            )}
            <a className="user-action-link" href="/renovar">Renove aqui</a>
            <button onClick={() => setView("password")}>Senha</button>
            <button onClick={logout}>Sair</button>
          </div>
        </section>

        <section className="side-section">
          <div className="side-title">Negócios</div>
          {businesses.map((item) => (
            <button
              className={`business-button ${item.id === business.id ? "active" : ""}`}
              key={item.id}
              onClick={() => openBusiness(item)}
            >
              <span className="business-avatar" style={{ background: item.color }}>
                {item.initials}
              </span>
              <span className="business-name">
                <strong>{item.name}</strong>
                <span>{item.niche}</span>
              </span>
              <span className="count">{item.products.reduce((sum, current) => sum + current.prompts.length, 0)}</span>
            </button>
          ))}
          <div className="side-actions">
            <button onClick={createBusiness}>Criar</button>
            <button onClick={editBusiness}>Editar</button>
            <button className="danger-action" onClick={deleteBusiness}>
              Excluir
            </button>
          </div>
        </section>
      </aside>

      <section className="main">
        {view === "admin" ? (
          <section className="admin-screen">
            <header className="topbar admin-topbar">
              <div>
                <h1>Gestão de usuários</h1>
                <p>Crie acessos, gere senha temporária e bloqueie clientes quando necessário.</p>
              </div>
              <button className="secondary" onClick={() => Promise.all([loadAdminUsers(), loadAiUsage()])}>
                Atualizar
              </button>
            </header>

            <section className="admin-grid">
              <form className="admin-create" onSubmit={createUser}>
                <h2>Novo usuário</h2>
                <label className="field">
                  <span className="field-label">Email</span>
                  <input value={newUserEmail} onChange={(event) => setNewUserEmail(event.target.value)} type="email" placeholder="cliente@email.com" />
                </label>
                <label className="field">
                  <span className="field-label">Nome</span>
                  <input value={newUserName} onChange={(event) => setNewUserName(event.target.value)} placeholder="Nome do cliente" />
                </label>
                <label className="field">
                  <span className="field-label">WhatsApp</span>
                  <input value={newUserPhone} onChange={(event) => setNewUserPhone(event.target.value)} placeholder="5511999999999" />
                </label>
                <label className="field">
                  <span className="field-label">Plano</span>
                  <input value={newUserPlan} onChange={(event) => setNewUserPlan(event.target.value)} placeholder="mensal, trimestral ou semestral" />
                </label>
                <button className="primary" type="submit">
                  Criar acesso
                </button>
                {generatedAccess && <textarea className="access-box" readOnly value={generatedAccess} />}
              </form>

              <section className="admin-users">
                <div className="ai-usage-panel">
                  <div className="panel-head">
                    <div>
                      <h2>Uso de IA</h2>
                      <span>Estimativa interna do modelo {aiUsage?.model ?? "gpt-4o"}</span>
                    </div>
                  </div>
                  <div className="ai-usage-grid">
                    <div>
                      <strong>{formatUsd(aiUsage?.month.estimatedCostUsd ?? 0)}</strong>
                      <em>{formatApproxBrlFromUsd(aiUsage?.month.estimatedCostUsd ?? 0)} aprox.</em>
                      <span>custo estimado no mês</span>
                    </div>
                    <div>
                      <strong>{aiUsage?.month.requests ?? 0}</strong>
                      <span>gerações no mês</span>
                    </div>
                    <div>
                      <strong>{formatUsd(aiUsage?.total.estimatedCostUsd ?? 0)}</strong>
                      <em>{formatApproxBrlFromUsd(aiUsage?.total.estimatedCostUsd ?? 0)} aprox.</em>
                      <span>custo estimado total</span>
                    </div>
                  </div>
                  <div className="ai-usage-list">
                    {aiUsage?.byUser.map((item) => (
                      <div key={item.userId}>
                        <span>
                          <strong>{item.name}</strong>
                          <small>{item.email}</small>
                        </span>
                        <span>{item.requests} usos</span>
                        <strong>{formatUsd(item.estimatedCostUsd)} / {formatApproxBrlFromUsd(item.estimatedCostUsd)}</strong>
                      </div>
                    ))}
                    {aiUsage && !aiUsage.byUser.length && <p className="empty-state">Nenhum uso de IA registrado neste mês.</p>}
                  </div>
                </div>

                <div className="panel-head">
                  <div>
                    <h2>Usuários</h2>
                    <span>{adminUsers.length} cadastros</span>
                  </div>
                </div>
                <div className="user-list">
                  {adminUsers.map((user) => (
                    <article className="user-card" key={user.id}>
                      <div>
                        <strong>{user.name}</strong>
                        <span>{user.email}</span>
                        <small>
                          {user.role} - {user.status} - {user._count.businesses} negócios
                        </small>
                        <small>
                          Plano {user.plan ?? "mensal"} - {subscriptionInfo(user).label}
                        </small>
                        {user.lastPaymentAt && <small>Ultimo pagamento em {formatDate(user.lastPaymentAt)}</small>}
                      </div>
                      <div className="user-card-actions">
                        <button className="secondary" onClick={() => editAdminUser(user)}>
                          Editar
                        </button>
                        <button className="secondary" onClick={() => resetUserPassword(user.id)}>
                          Resetar senha
                        </button>
                        <button className={`secondary ${user.status === "ACTIVE" ? "danger" : ""}`} onClick={() => toggleUserStatus(user)}>
                          {user.status === "ACTIVE" ? "Bloquear" : "Liberar"}
                        </button>
                        <button className="secondary danger" onClick={() => deleteAdminUser(user)}>
                          Excluir
                        </button>
                      </div>
                    </article>
                  ))}
                  {!adminUsers.length && <p className="empty-state">Nenhum usuário carregado.</p>}
                </div>
              </section>
            </section>
          </section>
        ) : view === "home" ? (
          <section className="welcome-screen">
            <div className="welcome-hero">
              <span className="welcome-kicker">Bem-vindo</span>
              <h1>TikPrompt Studio</h1>
              <p>
                Organize prompts por negócio e produto, gere falas de vídeo com IA e mantenha suas variações de imagem, vídeo e copy prontas para produção.
              </p>
              <div className="welcome-audience">
                <strong>Público-alvo</strong>
                <span>Criadores de conteúdo para vendas no TikTok, Instagram, Facebook e empreendedores de e-commerce que produzem conteúdo em escala.</span>
              </div>
              <div className="welcome-actions">
                <button
                  className="primary"
                  onClick={() => {
                    setCategory("Imagem");
                    setVideoTakeType(defaultVideoTypes[0]);
                    setView("library");
                  }}
                >
                  Abrir biblioteca
                </button>
                <button className="secondary" onClick={createBusiness}>
                  Criar negócio
                </button>
              </div>
            </div>

            <div className="welcome-stats">
              <h2>Cadastros</h2>
              <div className="welcome-stats-grid">
                <div>
                  <strong>{businesses.length}</strong>
                  <span>negócios</span>
                </div>
                <div>
                  <strong>{totalProducts}</strong>
                  <span>produtos</span>
                </div>
                <div>
                  <strong>{totalPrompts}</strong>
                  <span>prompts</span>
                </div>
                <div>
                  <strong>{totalVideos}</strong>
                  <span>vídeos</span>
                </div>
              </div>
            </div>

            <section className="welcome-creative" aria-label="Produção de conteúdo para redes sociais">
              <div className="creative-phone">
                <div className="phone-top" />
                <div className="phone-video">
                  <span className="play-mark">▶</span>
                </div>
                <strong>Prompt pronto</strong>
                <span>gerar, copiar e produzir</span>
              </div>
              <div className="creative-strip" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="creative-clapper">
                <div className="clapper-top">
                  <span />
                  <span />
                  <span />
                </div>
                <strong>Vídeo 01</strong>
                <span>Gancho + Interesse + CTA</span>
              </div>
              <div className="creative-socials">
                <span className="social-logo tiktok">TikTok</span>
                <span className="social-logo instagram">Instagram</span>
                <span className="social-logo facebook">Facebook</span>
                <span className="social-logo youtube">YouTube</span>
              </div>
              <div className="creative-caption">
                <strong>Conteúdo em escala</strong>
                <span>Imagem, vídeo, copy e falas com IA para vender todos os dias.</span>
              </div>
            </section>

            <div className="welcome-grid">
              <article className="welcome-card ai-card">
                <h2>Falas com IA</h2>
                <p>Descreva o produto e gere Gancho, Interesse e CTA para o vídeo inteiro, com prévia editável antes de aplicar nos cards.</p>
              </article>
              <article className="welcome-card">
                <h2>Tudo em um só lugar</h2>
                <p>Chega de abrir 10 abas diferentes para encontrar o prompt certo. Imagens, roteiros de vídeo e copies ficam organizados a um clique.</p>
              </article>
              <article className="welcome-card">
                <h2>Prompts por negócio e produto</h2>
                <p>Cada negócio tem sua própria estrutura de produtos. Você cria uma vez, organiza do seu jeito e acessa sem confusão.</p>
              </article>
              <article className="welcome-card">
                <h2>Vídeos com partes numeradas</h2>
                <p>Produza vídeos com consistência usando partes individuais e o campo SPEECH destacado para editar a fala com agilidade.</p>
              </article>
              <article className="welcome-card">
                <h2>Copies prontas para copiar</h2>
                <p>Legendas, CTAs e copies de postagem ficam salvas por produto, com cópia em um clique para não reescrever o que já funcionou.</p>
              </article>
            </div>
          </section>
        ) : (
          <>
        <header className="topbar">
          <div>
            <h1>{business.name}</h1>
            <p>
              {business.niche} - {product?.name ?? "sem produto"} - {categoryTabLabel(category)}
            </p>
          </div>
          <label className="search">
            Buscar
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Prompt, tag ou produto" />
          </label>
        </header>

        <div className={`product-focus-layout ${product && !productPickerOpen ? "is-focused" : ""} ${editorOpen ? "editor-active" : ""}`}>
        <div className="product-zone">
          <section className="product-row">
            <div className="product-selector">
              <div className="product-selector-head">
                <span className="field-label product-chooser-label">Escolha aqui o produto:</span>
                {product && !productPickerOpen && (
                  <button className="product-back-button" onClick={() => setProductPickerOpen(true)} type="button">
                    ← VOLTAR
                  </button>
                )}
              </div>
              {product ? (
                <button className="product-current" onClick={() => setProductPickerOpen((current) => !current)} disabled={!business.products.length}>
                  {product.imageUrl && <img className="product-thumb" src={product.imageUrl} alt="" />}
                  <span>
                    <small>Produto selecionado</small>
                    <strong>{product.name}</strong>
                    {productFavoriteGroup(product) && <em>Grupo: {productFavoriteGroup(product)}</em>}
                  </span>
                  <span className="product-current-arrow">v</span>
                </button>
              ) : (
                <div className="product-current product-group-entry">
                  <div className="product-group-summary">
                    <small>Selecione por grupo</small>
                    <strong>Escolha um grupo</strong>
                    <em>{business.products.length} produtos cadastrados</em>
                  </div>
                  <div className="product-group-buttons">
                    <button
                      className={productPickerMode === "all" ? "active" : ""}
                      onClick={() => {
                        setProductPickerMode("all");
                        setProductPickerOpen(true);
                      }}
                      type="button"
                    >
                      Todos
                    </button>
                    {favoriteGroups.map((group) => (
                      <button
                        className={sameText(productPickerMode, group) ? "active" : ""}
                        key={group}
                        onClick={() => {
                          setProductPickerMode(group);
                          setFavoriteGroupName(group);
                          setProductPickerOpen(true);
                        }}
                        type="button"
                      >
                        {group} {favoriteGroupCount(group) ? `(${favoriteGroupCount(group)})` : ""}
                      </button>
                    ))}
                  </div>
                  <span className="product-current-arrow">v</span>
                </div>
              )}
            </div>
            <div className="action-row">
              <button
                className="secondary"
                disabled={!product}
                onClick={() => {
                  const nextName = window.prompt("Editar nome do produto", product?.name ?? "");
                  if (nextName !== null) renameProduct(nextName);
                }}
              >
                Editar produto
              </button>
              <span className="action-help-wrap">
                <button className="secondary" onClick={createProduct}>
                  Criar produto
                </button>
                <HelpDot text={"Criar produto:\nUse quando for cadastrar um novo item da loja, como vestido, sapato, bolsa ou outro produto.\nCada produto guarda seus prompts de imagem, video e copy separados."} />
              </span>
              <span className="action-help-wrap">
                <button className="secondary" onClick={duplicateProduct} disabled={!product}>
                  Duplicar
                </button>
                <HelpDot text={"Duplicar produto:\nUse quando um produto novo vai reaproveitar a mesma estrutura de prompts.\nDepois de duplicar, altere nome, falas e prompts conforme o novo produto."} />
              </span>
              <button className="secondary copy-store-button" onClick={openCopyStoreModal} disabled={!product || businesses.length <= 1}>
                Copiar loja
              </button>
              <button className="secondary danger" onClick={deleteProduct} disabled={!product}>
                Excluir
              </button>
              <button
                className={`secondary week-toggle ${product && productIsInFavoriteGroup(product, selectedFavoriteGroup) ? "active" : ""}`}
                onClick={() => toggleProductFavoriteGroup()}
                disabled={!product}
              >
                {product && productIsInFavoriteGroup(product, selectedFavoriteGroup) ? `No ${selectedFavoriteGroup}` : `Favoritar ${selectedFavoriteGroup}`}
              </button>
              <label className={`secondary product-photo-button ${!product ? "disabled" : ""}`}>
                Alterar foto
                <input
                  accept="image/*"
                  disabled={!product}
                  hidden
                  type="file"
                  onChange={async (event) => {
                    await updateProductImage(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </label>
              {product && <ReadyImages key={product.id} productId={product.id} productName={product.name} initialCount={product._count?.readyImages} />}
            </div>
            {product && !productPickerOpen && (
              <figure className="product-detail-preview">
                <figcaption>
                  <span>Foto do produto</span>
                  <strong>{product.name}</strong>
                </figcaption>
                {product.imageUrl ? (
                  <button
                    className="product-detail-image-button"
                    onClick={() => setProductImagePreviewOpen(true)}
                    title="Ampliar foto"
                    type="button"
                  >
                    <img src={product.imageUrl} alt={product.name} />
                    <span className="product-detail-zoom-indicator" aria-hidden="true" />
                  </button>
                ) : (
                  <div className="product-detail-placeholder">Adicione uma foto para visualizar os detalhes do produto.</div>
                )}
              </figure>
            )}
          </section>

          {product && (
            <section className="product-description-box">
              <div className="product-description-meta">
                <span>
                  <strong>Descrição do produto para IA</strong>
                  <small>Informe tecido, diferenciais, benefícios e detalhes visíveis. Os tamanhos não serão usados na copy.</small>
                </span>
                <button
                  className={`copy-color-button ${product.copyColor ? "active" : ""}`}
                  onClick={() => {
                    setCopyColorDraft(product.copyColor ?? "");
                    setCopyColorModalOpen(true);
                  }}
                  type="button"
                >
                  {product.copyColor ? `Cor da copy: ${product.copyColor}` : "Definir cor da copy"}
                </button>
              </div>
              <textarea
                aria-label="Descrição do produto para IA"
                value={productDescriptionDraft}
                onBlur={() => {
                  if (productDescriptionDraft !== (product.description ?? "")) {
                    updateProductDescription(productDescriptionDraft);
                  }
                }}
                onChange={(event) => setProductDescriptionDraft(event.target.value)}
                placeholder="Ex: Vestido midi em viscose, alça fina, caimento leve, ideal para verão..."
              />
            </section>
          )}

          {productPickerOpen && (
            <section className="product-picker">
              <div className="product-picker-head">
                <div>
                  <h2>Produtos</h2>
                  <span>{filteredProducts.length} encontrados em {business.name}</span>
                  <p className="product-picker-hint">Crie grupos como Semana, Mês ou Campanha. Selecione o produto e use o botão Favoritar no menu principal.</p>
                  <div className="product-picker-filters">
                    <button className={productPickerMode === "all" ? "active" : ""} onClick={() => setProductPickerMode("all")}>
                      Todos
                    </button>
                    {favoriteGroups.map((group) => {
                      const count = favoriteGroupCount(group);
                      return (
                        <button
                          className={sameText(productPickerMode, group) ? "active" : ""}
                          key={group}
                          onClick={() => {
                            setProductPickerMode(group);
                            setFavoriteGroupName(group);
                          }}
                        >
                          {group} {count ? `(${count})` : ""}
                        </button>
                      );
                    })}
                    <button onClick={createFavoriteGroup}>+</button>
                    <button onClick={editFavoriteGroup}>Editar grupo</button>
                    <button onClick={deleteFavoriteGroup}>Excluir grupo</button>
                  </div>
                </div>
                <label className="product-picker-search">
                  Buscar produto
                  <input value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Nome do produto" />
                </label>
              </div>
              <div className="product-card-grid">
                {!filteredProducts.length && <p className="empty-state">Nenhum produto encontrado.</p>}
                {filteredProducts.map((item) => (
                  <article
                    className={`product-card ${item.id === product?.id ? "active" : ""} ${productFavoriteGroup(item) ? "week-focus" : ""}`}
                    key={item.id}
                  >
                    <button
                      className="product-card-select"
                      onClick={() => {
                        setProductId(item.id);
                        setProductPickerOpen(false);
                        setProductSearch("");
                        closeEditor();
                      }}
                    >
                      {item.imageUrl && <img className="product-card-thumb" src={item.imageUrl} alt="" />}
                      <strong>{item.name}</strong>
                    </button>
                    {productFavoriteGroup(item) && <span className="product-card-week active">{productFavoriteGroup(item)}</span>}
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>

        <section className="tabs-row">
          <div className="tabs">
            {categories.map((item) => (
              <button
                className={`tab ${item === category ? "active" : ""}`}
                key={item}
                onClick={() => {
                  setCategory(item);
                  if (item === "Video" && videoTypeOptions.length) setVideoTakeType(videoTypeOptions[0]);
                  closeEditor();
                }}
              >
                  {categoryTabLabel(item)}
              </button>
            ))}
          </div>
          <div className="metrics">
            <div className="metric">
              <strong>{product?.prompts.length ?? 0}</strong> prompts
            </div>
          </div>
        </section>

        {category === "Video" && (
          <section className="subtabs-row">
            <span className="subtabs-label">Tipos de vídeos</span>
            <div className="subtabs">
              {videoTypeOptions.map((item) => (
                <button
                  className={`subtab ${item === videoTakeType ? "active" : ""}`}
                  key={item}
                  onClick={() => {
                    setVideoTakeType(item);
                    closeEditor();
                  }}
                >
                  {takeTypeLabel(item)}
                </button>
              ))}
              <button className="subtab add-subtab" onClick={createVideoType} title="Criar tipo de vídeo">
                +
              </button>
              <button className="subtab manage-subtab" onClick={editVideoType} disabled={!product || !videoTakeType}>
                Editar
              </button>
              <button className="subtab manage-subtab danger-subtab" onClick={deleteVideoType} disabled={!product || !videoTakeType || videoTypeOptions.length <= 1}>
                Excluir
              </button>
            </div>
            <span className="subtabs-note">Crie ou duplique cards e depois arraste para organizar por vídeo e ordem das partes.</span>
          </section>
        )}

        <section className={`workspace ${editorOpen ? "" : "library-only"}`}>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Biblioteca</h2>
                <span>{prompts.length} {prompts.length === 1 ? "item" : "itens"} em {product?.name ?? "sem produto"} / {categoryTabLabel(category)}</span>
              </div>
              <span className="action-help-wrap">
                <button className="secondary" onClick={createPrompt} disabled={!product}>
                  Criar prompt
                </button>
                <HelpDot text={"Criar prompt:\nCria um novo card dentro da categoria atual.\nEm Video, ele ja abre com SPEECH para editar a fala.\nDepois de criar ou duplicar um video, arraste o card para a posicao desejada.\nEm Imagem ou Copy, cole o prompt completo que voce usa na sua ferramenta."} />
              </span>
            </div>
            <div className="prompt-list">
              {!product && <p className="empty-state">Crie um produto para salvar prompts.</p>}
              {product && !prompts.length && <p className="empty-state">Nenhum prompt nesta categoria. Clique em Criar prompt.</p>}
              {category !== "Video" && prompts.map((prompt) => renderPromptCard(prompt))}
              {category === "Video" &&
                promptGroups.map((group) => (
                  <section
                    className={`script-group ${draggedPromptId ? "drop-ready" : ""}`}
                    key={group.scriptGroup}
                    onDragOver={(event) => {
                      if (!draggedPromptId) return;
                      event.preventDefault();
                    }}
                    onDrop={async (event) => {
                      if (!draggedPromptId) return;
                      event.preventDefault();
                      await moveVideoPrompt(draggedPromptId, group.scriptGroup);
                    }}
                  >
                    <div className="script-group-head">
                      <div>
                        <h3>{scriptGroupLabel(group.scriptGroup)}</h3>
                        <span>{group.prompts.length} partes neste video</span>
                      </div>
                      <div className="script-group-actions">
                        <button
                          className="secondary ai-video-button"
                          disabled={generatingVideoSpeechGroup === group.scriptGroup}
                          onClick={() => setVideoSpeechFormatTarget({ scriptGroup: group.scriptGroup, prompts: group.prompts })}
                        >
                          {generatingVideoSpeechGroup === group.scriptGroup ? "Gerando..." : "Gerar falas IA"}
                        </button>
                        <button className="secondary duplicate-video-button" onClick={() => duplicateScriptGroup(group.scriptGroup, group.prompts)}>
                          Duplicar
                        </button>
                      </div>
                    </div>
                    <div className="script-group-grid">{group.prompts.map((prompt) => renderPromptCard(prompt, group.scriptGroup))}</div>
                  </section>
                ))}
            </div>
          </section>

          {editorOpen && (
            <section className="panel editor">
              <div className="panel-head">
                <div>
                  <h2>{draft?.title ?? "Editor"}</h2>
                  <span>Prompt completo salvo para copiar e colar</span>
                </div>
                <div className="editor-head-actions">
                  <button className="ghost" onClick={closeEditor}>
                    Fechar
                  </button>
                  <button className="secondary" onClick={savePrompt}>
                    Salvar edição
                  </button>
                </div>
              </div>

              {draft && (
                <div className="editor-body">
                  <div className="card-meta-grid">
                    <label className="field">
                      <span className="field-label">Nome do card</span>
                      <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
                    </label>
                    {draft.category === "Video" && (
                      <label className="field">
                        <span className="field-label">Identificação do bloco</span>
                        <select value={inferSpeechRole(draft)} onChange={(event) => setDraft({ ...draft, description: event.target.value })}>
                          {speechRoleOptions.map((item) => (
                            <option value={item} key={item}>
                              {item}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {draft.category === "Video" && (
                      <label className="field">
                        <span className="field-label">Tipo de video</span>
                        <select value={draft.takeType ?? defaultVideoTypes[0]} onChange={(event) => setDraft({ ...draft, takeType: event.target.value })}>
                          {videoTypeOptions.map((item) => (
                            <option value={item} key={item}>
                              {takeTypeLabel(item)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {draft.category === "Video" && (
                      <label className="field compact-number-field">
                        <span className="field-label">Video / grupo</span>
                        <input
                          value={scriptGroupNumber(draft.scriptGroup)}
                          max={99}
                          min={1}
                          onChange={(event) => setDraft({ ...draft, scriptGroup: `Video ${Number(event.target.value) || 1}` })}
                          type="number"
                        />
                      </label>
                    )}
                    {draft.category === "Video" && (
                      <label className="field compact-number-field">
                        <span className="field-label">Ordem da parte</span>
                        <input
                          value={draft.takeOrder ?? ""}
                          onChange={(event) => setDraft({ ...draft, takeOrder: Number(event.target.value) || null })}
                          max={99}
                          min={1}
                          type="number"
                        />
                      </label>
                    )}
                  </div>

                  {draft.lineTokenPrefix && (
                    <section className="speech-card">
                      <div className="speech-card-head">
                        <div className="speech-title">
                          <span className="speech-pill">{draft.lineSectionTitle ?? "SPEECH (Portuguese BR)"}</span>
                          <span className="speech-hint">{draft.lineHelp ?? "Campo de edição rápida"}</span>
                        </div>
                        <button className="speech-ai-button" onClick={generateSpeech} disabled={generatingSpeech} type="button">
                          {generatingSpeech ? "Gerando..." : "Criar / Regenerar fala"}
                        </button>
                      </div>
                      <textarea
                        value={draft.speechLines.join("\n\n")}
                        onChange={(event) =>
                          {
                            const speechLines = event.target.value
                              .replace(/\r/g, "")
                              .split(/\n+/)
                              .filter((line) => line.trim().length > 0);
                            setDraft({
                              ...draft,
                              speechLines,
                              template: syncSpeechSection(draft.template, speechLines)
                            });
                          }
                        }
                      />
                    </section>
                  )}

                  <label className="template-area">
                    <span className="field-label">
                      Prompt completo
                      <span>{draft.template.length} caracteres</span>
                    </span>
                    <textarea
                      value={draft.template}
                      onChange={(event) => {
                        const template = event.target.value;
                        const speechLines = draft.category === "Video" ? resolveSpeechLinesFromTemplate(template, draft.speechLines) : [];
                        setDraft({ ...draft, template, speechLines });
                      }}
                    />
                  </label>
                </div>
              )}

              <div className="editor-footer">
                <button className="primary" onClick={savePrompt}>
                  Salvar
                </button>
              </div>
            </section>
          )}
        </section>
        </div>
          </>
        )}
      </section>

      {videoSpeechPreview && (
        <section className="speech-preview-backdrop" role="dialog" aria-modal="true" aria-label="Prévia das falas do vídeo">
          <div className="speech-preview-modal">
            <div className="panel-head">
              <div>
                <h2>Prévia das falas</h2>
                <span>
                  {scriptGroupLabel(videoSpeechPreview.scriptGroup)} - {videoSpeechPreview.partCount}x8s ({videoSpeechPreview.partCount * 8}s) - revise antes de aplicar
                  {videoSpeechPreview.strategy ? ` | Ângulo: ${videoSpeechPreview.strategy.name}` : ""}
                </span>
              </div>
              <button className="ghost" onClick={() => setVideoSpeechPreview(null)}>
                Fechar
              </button>
            </div>
            <div className="speech-preview-list">
              {videoSpeechPreview.items.map((item) => (
                <article key={item.promptId}>
                  <span>{`Parte ${item.takeOrder} - ${item.role}`}</span>
                  <strong>{item.title}</strong>
                  <textarea value={item.speech} onChange={(event) => updateVideoSpeechPreviewItem(item.promptId, event.target.value)} />
                </article>
              ))}
            </div>
            <div className="speech-preview-actions">
              <button className="secondary" disabled={Boolean(generatingVideoSpeechGroup)} onClick={regenerateCurrentVideoSpeechPreview}>
                {generatingVideoSpeechGroup ? "Gerando..." : "Gerar outra versão"}
              </button>
              <button className="secondary" onClick={() => setVideoSpeechPreview(null)}>
                Cancelar
              </button>
              <button className="primary" onClick={applyVideoSpeechPreview}>
                Aplicar falas
              </button>
            </div>
          </div>
        </section>
      )}

      {videoSpeechFormatTarget && (
        <section className="speech-preview-backdrop" role="dialog" aria-modal="true" aria-label="Escolher duração do vídeo">
          <div className="speech-preview-modal speech-format-modal">
            <div className="panel-head">
              <div>
                <h2>Escolha a duração</h2>
                <span>A IA adapta Gancho, Interesse e CTA ao formato selecionado.</span>
              </div>
              <button className="ghost" onClick={() => setVideoSpeechFormatTarget(null)}>
                Fechar
              </button>
            </div>
            <div className="speech-format-options">
              {[1, 2, 3].map((partCount) => {
                const unavailable = videoSpeechFormatTarget.prompts.length < partCount;
                return (
                  <button
                    key={partCount}
                    className="speech-format-option"
                    disabled={unavailable || Boolean(generatingVideoSpeechGroup)}
                    onClick={async () => {
                      const target = videoSpeechFormatTarget;
                      setVideoSpeechFormatTarget(null);
                      await generateVideoSpeechPreview(target.scriptGroup, target.prompts, partCount);
                    }}
                  >
                    <strong>{`${partCount} ${partCount === 1 ? "parte" : "partes"}`}</strong>
                    <span>{`${partCount * 8} segundos`}</span>
                    <small>
                      {partCount === 1
                        ? "Gancho, benefício e CTA juntos"
                        : partCount === 2
                          ? "Gancho + Interesse e CTA no final"
                          : "Gancho, Interesse e CTA separados"}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {productImagePreviewOpen && product?.imageUrl && (
        <section
          className="product-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Foto ampliada de ${product.name}`}
          onClick={() => setProductImagePreviewOpen(false)}
        >
          <div className="product-image-lightbox-modal" onClick={(event) => event.stopPropagation()}>
            <button className="secondary" onClick={() => setProductImagePreviewOpen(false)} type="button">
              Fechar
            </button>
            <img src={product.imageUrl} alt={product.name} />
          </div>
        </section>
      )}

      {copyColorModalOpen && product && (
        <section className="speech-preview-backdrop" role="dialog" aria-modal="true" aria-label="Definir cor usada na copy">
          <div className="speech-preview-modal copy-color-modal">
            <div className="panel-head">
              <div>
                <h2>Cor da próxima copy</h2>
                <span>{product.name} - atualize sempre que mudar a cor da peça</span>
              </div>
              <button className="ghost" onClick={() => setCopyColorModalOpen(false)} type="button">
                Fechar
              </button>
            </div>
            <div className="copy-color-body">
              <label className="field">
                <span className="field-label">Cor que a IA deve mencionar</span>
                <input
                  autoFocus
                  value={copyColorDraft}
                  onChange={(event) => setCopyColorDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") updateProductCopyColor(copyColorDraft);
                  }}
                  placeholder="Ex: azul-marinho, vermelho, preto"
                />
              </label>
              <p>Deixe vazio quando não quiser citar uma cor. A IA não vai inventar outra cor.</p>
            </div>
            <div className="speech-preview-actions">
              <button className="secondary" onClick={() => setCopyColorModalOpen(false)} type="button">
                Cancelar
              </button>
              <button className="primary" onClick={() => updateProductCopyColor(copyColorDraft)} type="button">
                Salvar cor
              </button>
            </div>
          </div>
        </section>
      )}

      {copyStoreOpen && product && business && (
        <section className="speech-preview-backdrop" role="dialog" aria-modal="true" aria-label="Copiar produto para outra loja">
          <div className="speech-preview-modal copy-store-modal">
            <div className="panel-head">
              <div>
                <h2>Copiar produto para loja</h2>
                <span>{product.name} - escolha uma loja destino</span>
              </div>
              <button className="ghost" onClick={() => setCopyStoreOpen(false)}>
                Fechar
              </button>
            </div>
            <div className="copy-store-list">
              {businesses
                .filter((item) => item.id !== business.id)
                .map((item) => (
                  <button className="copy-store-option" key={item.id} onClick={() => copyProductToBusiness(item)}>
                    <span>
                      <strong>{item.name}</strong>
                      <small>{item.niche}</small>
                    </span>
                    <span className="copy-store-action">Copiar para esta loja</span>
                  </button>
                ))}
            </div>
            <div className="speech-preview-actions">
              <button className="secondary" onClick={() => setCopyStoreOpen(false)}>
                Cancelar
              </button>
            </div>
          </div>
        </section>
      )}

      <div className={`toast ${toast ? "show" : ""}`}>{toast}</div>
    </main>
  );
}

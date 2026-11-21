import { NextResponse } from "next/server";
import { descriptionWithoutSizes, lockProductCta, productCtaForVariation, removeSizeReferences } from "@/lib/ai-cta";
import { aiSpeechModel, estimateAiCostUsd } from "@/lib/ai-costs";
import { copyStrategyIndexFor, copyStrategyInstruction } from "@/lib/ai-copy-strategy";
import { requireUser } from "@/lib/auth";
import { ensureDatabaseSchema } from "@/lib/db-setup";
import { prisma } from "@/lib/prisma";

type OpenAIUsage = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
};

function outputText(data: unknown) {
  const response = data as {
    output_text?: string;
    output?: Array<{ content?: Array<{ text?: string; type?: string; refusal?: string }> }>;
  };
  if (response.output_text) return response.output_text.trim();

  const directText =
    response.output
      ?.flatMap((item) => item.content ?? [])
      .map((content) => content.text ?? content.refusal ?? "")
      .join("\n")
      .trim() ?? "";

  if (directText) return directText;

  const found: string[] = [];
  const visit = (value: unknown) => {
    if (!value || found.length) return;
    if (typeof value !== "object") return;
    for (const [key, entry] of Object.entries(value)) {
      if ((key === "text" || key === "output_text") && typeof entry === "string" && entry.trim()) {
        found.push(entry.trim());
        return;
      }
      if (typeof entry === "object") visit(entry);
    }
  };
  visit(data);

  return found[0] ?? "";
}

function cleanSpeech(text: string) {
  return text
    .replace(/^```(?:text|json)?/i, "")
    .replace(/```$/i, "")
    .replace(/^["'“”]+/, "")
    .replace(/["'“”]+$/, "")
    .trim();
}

function buildSpeechInstruction(options: {
  businessName: string;
  productName: string;
  productDescription: string;
  copyColor: string;
  promptTitle: string;
  speechRole: string;
  takeType: string;
  scriptGroup: string;
  takeOrder: number;
  generationIndex: number;
  ctaText: string;
  currentSpeech: string;
}) {
  const safeDescription = descriptionWithoutSizes(options.productDescription);
  const isCta = options.speechRole.toLowerCase().includes("cta");
  const colorInstruction = options.copyColor
    ? `Cor escolhida para esta geração: ${options.copyColor}. Use essa cor de forma natural se a função for Gancho ou Interesse e não mencione outras cores.`
    : "Cor escolhida para esta geração: não informada. Não invente uma cor específica.";

  return [
    "Você é um copywriter brasileiro especialista em vídeos curtos para TikTok Shop, Instagram e e-commerce.",
    "Crie uma única fala natural em português brasileiro para o campo SPEECH de um prompt de vídeo.",
    `A função desta fala é: ${options.speechRole}.`,
    "Antes de escrever, monte mentalmente um banco com todos os fatos concretos da descrição e da cor cadastrada.",
    "Se a função for Gancho, use uma abertura específica para o produto e conecte 1 ou 2 fatos reais ao ângulo desta versão; evite pergunta genérica.",
    "Nunca mencione tamanhos, numeração, medidas, faixas como P ao GG ou como a grade veste, mesmo que apareçam na descrição ou na fala anterior.",
    `Se a função for CTA, responda somente com esta variação, sem acrescentar nada: ${options.ctaText}`,
    "Não acrescente benefícios ou outras características da peça no CTA, pois eles já foram apresentados no bloco anterior.",
    "Nunca use CTA com clique no link, link na bio, acesse o link, chama no direct ou manda mensagem.",
    "Se a função for Interesse, continue a conversa sem criar outro gancho e conecte de 2 a 3 detalhes relacionados da descrição.",
    "No Interesse, transforme cada característica em benefício percebido e use conectores naturais, sem parecer uma lista técnica.",
    "Para Interesse, prefira começar com expressões como: Esse modelo, Ele tem, Essa peça, O caimento, A proposta dele.",
    "Para Interesse, evite frases de abertura como: olha esse, você precisa ver, meninas olha, chegou agora, para tudo.",
    "A fala deve mirar 8 segundos em ritmo natural de conversa, sem ficar corrida.",
    "Use uma única frase fluida.",
    "Se for Gancho ou Interesse, use de 16 a 20 palavras para dar mais corpo sem perder velocidade.",
    "Se for CTA, use somente a variação indicada, sem acrescentar detalhes da peça.",
    "Use a descrição do produto para entender benefícios reais, mas não copie a descrição como lista técnica.",
    "Transforme características em benefícios percebidos pela cliente: tecido vira sensação no corpo, caimento vira como veste, praticidade vira segurança no uso real.",
    "A fala deve parecer uma vendedora experiente conversando na loja: humana, profissional, confiante e comercial sem parecer propaganda forçada.",
    "Evite frases genéricas como perfeito para qualquer ocasião, eleve seu estilo a outro patamar, peça indispensável, você vai amar ou você já imaginou.",
    "Evite palavras artificiais ou repetidas demais como silhueta, transformar seu look, arrasar, maravilhoso e incrível.",
    "Prefira detalhes concretos e naturais, conectando uma característica da peça a um motivo claro para comprar.",
    "Explore mais de um detalhe quando eles pertencerem ao mesmo ângulo de venda e couberem naturalmente na fala.",
    ...(isCta ? [] : copyStrategyInstruction(options.generationIndex)),
    "Use uma linguagem criativa, persuasiva, curiosa e com energia de TikTok Shop.",
    "Varie bastante o ângulo de venda e evite repetir estruturas comuns ou frases genéricas.",
    "Explore desejo, curiosidade, ocasião de uso, transformação visual, objeções comuns e benefícios percebidos.",
    "Pode ser mais ousado no gancho e mais comercial no CTA, sem ficar com cara de propaganda engessada.",
    "Não altere o prompt técnico. Não mencione instruções de câmera, ambiente, modelo, iluminação ou edição.",
    "Não invente dados objetivos específicos como tecido, composição, desconto, garantia, prazo de entrega, marca ou característica física que não esteja no produto.",
    "Responda somente com a fala final, sem título, sem aspas, sem markdown e sem explicações.",
    "",
    `Negócio: ${options.businessName}`,
    `Produto: ${options.productName}`,
    safeDescription ? `Descrição do produto sem informações de tamanho: ${safeDescription}` : "Descrição do produto: não informada",
    colorInstruction,
    `Card: ${options.promptTitle}`,
    `Identificação do bloco: ${options.speechRole}`,
    `Tipo de vídeo: ${options.takeType}`,
    `Vídeo/grupo: ${options.scriptGroup}`,
    `Parte: ${options.takeOrder}`,
    options.currentSpeech ? `Fala atual para variar ou melhorar: ${removeSizeReferences(options.currentSpeech)}` : "Fala atual: vazia"
  ].join("\n");
}

export async function POST(request: Request) {
  await ensureDatabaseSchema();
  const { user, response } = await requireUser();
  if (response || !user) return response;

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "OPENAI_API_KEY não configurada no Render." }, { status: 500 });
  }

  const body = await request.json();
  const promptId = String(body.promptId ?? "");
  const generationIndex = Math.max(0, Number.parseInt(String(body.generationIndex ?? 0), 10) || 0);
  if (!promptId) {
    return NextResponse.json({ error: "Informe o card de vídeo." }, { status: 400 });
  }

  const prompt = await prisma.prompt.findFirst({
    where: { id: promptId, category: "Video", business: { userId: user.id } },
    include: { product: true, business: true }
  });

  if (!prompt) {
    return NextResponse.json({ error: "Card de vídeo não encontrado." }, { status: 404 });
  }

  const currentSpeech = Array.isArray(body.speechLines) ? body.speechLines.join(" ") : prompt.speechLines.join(" ");
  const speechRole = String(body.speechRole ?? prompt.description ?? "").trim() || "Gancho";
  const strategyIndex = copyStrategyIndexFor(prompt.product.id, generationIndex);
  const ctaText = productCtaForVariation(strategyIndex);
  const text = buildSpeechInstruction({
    businessName: prompt.business.name,
    productName: prompt.product.name,
    productDescription: prompt.product.description ?? "",
    copyColor: prompt.product.copyColor ?? "",
    promptTitle: prompt.title,
    speechRole,
    takeType: prompt.takeType ?? "1-POV",
    scriptGroup: prompt.scriptGroup ?? "Video 1",
    takeOrder: prompt.takeOrder ?? 1,
    generationIndex: strategyIndex,
    ctaText,
    currentSpeech
  });
  const content: Array<{ type: "input_text"; text: string } | { type: "input_image"; image_url: string }> = [{ type: "input_text", text }];

  if (prompt.product.imageUrl?.startsWith("data:image/")) {
    content.push({ type: "input_image", image_url: prompt.product.imageUrl });
  }

  const aiResponse = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: aiSpeechModel,
      input: [{ role: "user", content }],
      max_output_tokens: 190,
      temperature: 1,
      top_p: 0.95,
      store: false
    })
  });

  const data = await aiResponse.json();
  if (!aiResponse.ok) {
    const error = data?.error?.message ?? "Não foi possível gerar a fala.";
    return NextResponse.json({ error }, { status: aiResponse.status });
  }

  const speech = lockProductCta(
    cleanSpeech(outputText(data)),
    speechRole,
    prompt.product.description ?? "",
    strategyIndex
  );
  if (!speech) {
    const status = typeof data?.status === "string" ? data.status : "";
    const details = typeof data?.incomplete_details?.reason === "string" ? data.incomplete_details.reason : "";
    const suffix = [status, details].filter(Boolean).join(" - ");
    return NextResponse.json({ error: `A IA não retornou uma fala válida.${suffix ? ` ${suffix}` : ""}` }, { status: 502 });
  }

  const usage = (data.usage ?? {}) as OpenAIUsage;
  const inputTokens = Number(usage.input_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  const estimatedCostUsd = estimateAiCostUsd(aiSpeechModel, inputTokens, outputTokens);

  await prisma.aiUsage.create({
    data: {
      userId: user.id,
      promptId: prompt.id,
      productName: prompt.product.name,
      model: aiSpeechModel,
      inputTokens,
      outputTokens,
      estimatedCostUsd
    }
  });

  return NextResponse.json({
    speech,
    speechLines: [speech],
    usage: {
      model: aiSpeechModel,
      inputTokens,
      outputTokens,
      totalTokens: Number(usage.total_tokens ?? inputTokens + outputTokens),
      estimatedCostUsd
    }
  });
}

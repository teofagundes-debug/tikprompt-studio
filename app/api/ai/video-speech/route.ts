import { NextResponse } from "next/server";
import { descriptionWithoutSizes, productCtaForVariation, removeSizeReferences } from "@/lib/ai-cta";
import { aiSpeechModel, estimateAiCostUsd } from "@/lib/ai-costs";
import { copyStrategyFor, copyStrategyIndexFor, copyStrategyInstruction } from "@/lib/ai-copy-strategy";
import { requireUser } from "@/lib/auth";
import { ensureDatabaseSchema } from "@/lib/db-setup";
import { prisma } from "@/lib/prisma";

type OpenAIUsage = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
};

type SpeechItem = {
  promptId: string;
  speech: string;
};

const videoSpeechResponseFormat = {
  type: "json_schema",
  name: "video_speech_response",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            promptId: { type: "string" },
            speech: { type: "string" }
          },
          required: ["promptId", "speech"]
        }
      }
    },
    required: ["items"]
  }
};

function outputText(data: unknown) {
  const response = data as {
    output_text?: string;
    output?: Array<{ content?: Array<{ text?: string; refusal?: string }> }>;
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
    .replace(/^["'“”]+/, "")
    .replace(/["'“”]+$/, "")
    .trim();
}

function speechRoleForFormat(partIndex: number, partCount: number) {
  if (partCount === 1) return "Gancho + Interesse + CTA";
  if (partCount === 2) return partIndex === 0 ? "Gancho + Interesse" : "Interesse + CTA";
  if (partIndex === 0) return "Gancho";
  if (partIndex === partCount - 1) return "CTA";
  return "Interesse";
}

function formatInstruction(partCount: number) {
  if (partCount === 1) {
    return [
      "Formato escolhido: 1 parte de 8 segundos.",
      "Crie uma abertura muito curta, específica e comercial, com 5 a 8 palavras, unindo Gancho e um benefício real do produto.",
      "Não escreva o CTA nessa abertura; o sistema acrescentará a variação selecionada automaticamente."
    ];
  }

  if (partCount === 2) {
    return [
      "Formato escolhido: 2 partes de 8 segundos, total aproximado de 16 segundos.",
      "Parte 1: una Gancho e Interesse em uma fala de 16 a 20 palavras, usando detalhes concretos da descrição.",
      "Parte 2: escreva somente uma continuação curta com benefício real, de 5 a 8 palavras. Não escreva CTA; o sistema acrescentará a variação selecionada automaticamente."
    ];
  }

  return [
    "Formato escolhido: 3 partes de 8 segundos, total aproximado de 24 segundos.",
    "Parte 1: Gancho específico com 16 a 20 palavras.",
    "Parte 2: Interesse com 16 a 20 palavras e de 2 a 3 detalhes relacionados.",
    "Parte 3: o sistema substituirá o conteúdo pela variação selecionada de CTA."
  ];
}

function speechWithLockedCta(speech: string, partIndex: number, partCount: number, ctaText: string) {
  const cleaned = removeSizeReferences(speech).trim();
  const isLastPart = partIndex === partCount - 1;

  if (!isLastPart) return cleaned;
  if (partCount === 3) return ctaText;

  const ctaStart = cleaned.search(/\b(?:confira|veja|acesse|clique|garanta|aproveite|corra)\b/i);
  const lead = (ctaStart >= 0 ? cleaned.slice(0, ctaStart) : cleaned)
    .replace(/[\s,;:.!?-]+$/g, "")
    .trim();

  return lead ? `${lead}. ${ctaText}` : ctaText;
}

function buildVideoInstruction(options: {
  businessName: string;
  productName: string;
  productDescription: string;
  copyColor: string;
  takeType: string;
  scriptGroup: string;
  partCount: number;
  ctaText: string;
  generationIndex: number;
  avoidSpeeches: string[];
  parts: Array<{
    promptId: string;
    title: string;
    role: string;
    takeOrder: number;
    currentSpeech: string;
  }>;
}) {
  const safeDescription = descriptionWithoutSizes(options.productDescription);
  const colorInstruction = options.copyColor
    ? `Cor escolhida para esta geração: ${options.copyColor}. Use essa cor de forma natural no Gancho ou Interesse e não mencione outras cores.`
    : "Cor escolhida para esta geração: não informada. Não invente uma cor específica.";

  return [
    "Você é um copywriter brasileiro especialista em vídeos curtos para TikTok Shop, Instagram e e-commerce.",
    "Crie as falas de todas as partes de UM vídeo como uma conversa contínua, natural e fluida.",
    "Cada parte deve mirar 8 segundos em ritmo natural de conversa, sem ficar corrida.",
    "Cada fala deve ter uma única frase fluida.",
    ...formatInstruction(options.partCount),
    `Variação de CTA selecionada para este vídeo: ${options.ctaText}`,
    "Não faça cada parte parecer um vídeo novo. Parte 2 em diante deve continuar a conversa da parte anterior.",
    "Antes de escrever, monte mentalmente um banco com todos os fatos concretos disponíveis na descrição e na cor cadastrada.",
    "Compare esse banco com as falas anteriores e priorize características ainda não usadas ou pouco exploradas.",
    "Gancho prende atenção com uma abertura específica para o produto e pode apresentar um detalhe concreto ligado ao ângulo desta versão.",
    options.partCount === 3
      ? "Interesse continua a mesma conversa e deve combinar de 2 a 3 detalhes relacionados da descrição, transformando cada um em benefício percebido."
      : "Nos formatos compactos, escolha somente os detalhes mais fortes que couberem naturalmente no tempo disponível.",
    options.partCount === 3
      ? "Quando a descrição permitir, Gancho e Interesse juntos devem explorar pelo menos 3 fatos concretos diferentes do produto."
      : "Não tente resumir a descrição inteira; clareza e naturalidade são mais importantes que quantidade de informações.",
    "Não escreva uma lista técnica: conecte os detalhes com expressões naturais e situações reais da cliente.",
    ...copyStrategyInstruction(options.generationIndex),
    "Nunca mencione tamanhos, numeração, medidas, faixas como P ao GG ou como a grade veste, mesmo que apareçam na descrição ou em falas anteriores.",
    "Não invente nem altere chamadas para ação. Quando solicitado, escreva somente o trecho anterior ao CTA, pois o sistema acrescentará a variação selecionada.",
    "Nunca use CTA com clique no link, link na bio, acesse o link, chama no direct ou manda mensagem.",
    "Para Interesse, prefira começar com expressões como: Esse modelo, Ele tem, Essa peça, O caimento, A proposta dele.",
    "Para Interesse, evite aberturas como: olha esse, você precisa ver, meninas olha, chegou agora, para tudo.",
    "Use a descrição do produto para entender benefícios reais, mas não copie a descrição como lista técnica.",
    "Transforme características em benefícios percebidos pela cliente: tecido vira sensação no corpo, caimento vira como veste, praticidade vira segurança no uso real.",
    "As falas devem parecer uma vendedora experiente conversando na loja: humanas, profissionais, confiantes e comerciais sem parecer propaganda forçada.",
    "Evite frases genéricas como perfeito para qualquer ocasião, eleve seu estilo a outro patamar, peça indispensável, você vai amar ou você já imaginou.",
    "Evite palavras artificiais ou repetidas demais como silhueta, transformar seu look, arrasar, maravilhoso e incrível.",
    "Prefira detalhes concretos e naturais, conectando uma característica da peça a um motivo claro para comprar.",
    "Use linguagem criativa, persuasiva, curiosa e com energia de TikTok Shop, sem cara de propaganda engessada.",
    options.avoidSpeeches.length
      ? "IMPORTANTE: esta versão deve mudar o ângulo, o formato da abertura e o conjunto principal de detalhes. Trocar apenas sinônimos não conta como uma nova versão."
      : "Crie uma versão com ângulo de venda claro, específico e natural.",
    "Não invente dados objetivos específicos como tecido, composição, desconto, garantia, prazo de entrega, marca ou característica física que não esteja no produto.",
    "Responda somente JSON válido neste formato: {\"items\":[{\"promptId\":\"id\",\"speech\":\"fala\"}]}",
    "Não inclua markdown, bloco de código, comentários, título, explicação ou texto fora do JSON.",
    "",
    `Negócio: ${options.businessName}`,
    `Produto: ${options.productName}`,
    safeDescription ? `Descrição do produto sem informações de tamanho: ${safeDescription}` : "Descrição do produto: não informada",
    colorInstruction,
    `Tipo de vídeo: ${options.takeType}`,
    `Vídeo/grupo: ${options.scriptGroup}`,
    "",
    "Partes do vídeo:",
    ...(options.avoidSpeeches.length
      ? ["Falas anteriores que devem ser evitadas:", ...options.avoidSpeeches.slice(-12).map((speech, index) => `${index + 1}. ${speech}`), ""]
      : []),
    ...options.parts.map(
      (part) =>
        `- promptId=${part.promptId}; Parte ${part.takeOrder}; Função=${part.role}; Card=${part.title}; Fala atual=${part.currentSpeech || "vazia"}`
    )
  ].join("\n");
}

function parseItems(text: string): SpeechItem[] {
  const cleaned = text
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
  const jsonText = cleaned.startsWith("{") ? cleaned : cleaned.match(/\{[\s\S]*\}/)?.[0] ?? cleaned;
  const parsed = JSON.parse(jsonText) as { items?: SpeechItem[] };
  return Array.isArray(parsed.items)
    ? parsed.items
        .map((item) => ({ promptId: String(item.promptId ?? ""), speech: cleanSpeech(String(item.speech ?? "")) }))
        .filter((item) => item.promptId && item.speech)
    : [];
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
  const promptIds = Array.isArray(body.promptIds) ? body.promptIds.map(String).filter(Boolean) : [];
  const avoidSpeeches = Array.isArray(body.avoidSpeeches)
    ? body.avoidSpeeches.map((item: unknown) => String(item).trim()).filter(Boolean).slice(-24)
    : [];
  const generationIndex = Math.max(0, Number.parseInt(String(body.generationIndex ?? 0), 10) || 0);
  const partCount = Math.min(3, Math.max(1, Number.parseInt(String(body.partCount ?? promptIds.length), 10) || 3));
  if (!promptIds.length) {
    return NextResponse.json({ error: "Informe os cards do vídeo." }, { status: 400 });
  }

  const prompts = await prisma.prompt.findMany({
    where: { id: { in: promptIds }, category: "Video", business: { userId: user.id } },
    include: { product: true, business: true },
    orderBy: [{ takeOrder: "asc" }, { createdAt: "asc" }]
  });

  if (prompts.length !== promptIds.length || !prompts.length) {
    return NextResponse.json({ error: "Não foi possível carregar todos os cards do vídeo." }, { status: 404 });
  }

  if (prompts.length !== partCount) {
    return NextResponse.json({ error: "A quantidade de cards não corresponde ao formato escolhido." }, { status: 400 });
  }

  const first = prompts[0];
  if (!prompts.every((prompt) => prompt.productId === first.productId && prompt.businessId === first.businessId)) {
    return NextResponse.json({ error: "Os cards precisam pertencer ao mesmo produto e negócio." }, { status: 400 });
  }

  const strategyIndex = copyStrategyIndexFor(first.product.id, generationIndex);
  const ctaText = productCtaForVariation(strategyIndex);
  const text = buildVideoInstruction({
    businessName: first.business.name,
    productName: first.product.name,
    productDescription: first.product.description ?? "",
    copyColor: first.product.copyColor ?? "",
    takeType: first.takeType ?? "1-POV",
    scriptGroup: first.scriptGroup ?? "Video 1",
    partCount,
    ctaText,
    generationIndex: strategyIndex,
    avoidSpeeches: avoidSpeeches.map(removeSizeReferences).filter(Boolean),
    parts: prompts.map((prompt, index) => ({
      promptId: prompt.id,
      title: prompt.title,
      role: speechRoleForFormat(index, partCount),
      takeOrder: prompt.takeOrder ?? index + 1,
      currentSpeech: removeSizeReferences(prompt.speechLines.join(" "))
    }))
  });
  const content: Array<{ type: "input_text"; text: string } | { type: "input_image"; image_url: string }> = [{ type: "input_text", text }];

  if (first.product.imageUrl?.startsWith("data:image/")) {
    content.push({ type: "input_image", image_url: first.product.imageUrl });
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
      text: { format: videoSpeechResponseFormat },
      max_output_tokens: 1200,
      temperature: avoidSpeeches.length ? 1.05 : 0.9,
      top_p: 0.95,
      store: false
    })
  });

  const data = await aiResponse.json();
  if (!aiResponse.ok) {
    const error = data?.error?.message ?? "Não foi possível gerar as falas.";
    return NextResponse.json({ error }, { status: aiResponse.status });
  }

  let items: SpeechItem[] = [];
  try {
    items = parseItems(outputText(data));
  } catch {
    return NextResponse.json({ error: "A IA não retornou falas em formato válido." }, { status: 502 });
  }

  const byId = new Map(items.map((item) => [item.promptId, item]));
  const orderedItems = prompts
    .map((prompt, index) => {
      const item = byId.get(prompt.id);
      if (!item) return undefined;
      return {
        ...item,
        speech: speechWithLockedCta(item.speech, index, partCount, ctaText)
      };
    })
    .filter(Boolean) as SpeechItem[];
  if (orderedItems.length !== prompts.length) {
    return NextResponse.json({ error: "A IA não retornou uma fala para cada parte do vídeo." }, { status: 502 });
  }

  const usage = (data.usage ?? {}) as OpenAIUsage;
  const inputTokens = Number(usage.input_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  const estimatedCostUsd = estimateAiCostUsd(aiSpeechModel, inputTokens, outputTokens);

  await prisma.aiUsage.create({
    data: {
      userId: user.id,
      promptId: null,
      productName: first.product.name,
      model: aiSpeechModel,
      inputTokens,
      outputTokens,
      estimatedCostUsd
    }
  });

  return NextResponse.json({
    strategy: copyStrategyFor(strategyIndex),
    partCount,
    items: orderedItems,
    usage: {
      model: aiSpeechModel,
      inputTokens,
      outputTokens,
      totalTokens: Number(usage.total_tokens ?? inputTokens + outputTokens),
      estimatedCostUsd
    }
  });
}

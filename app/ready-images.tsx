"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { readyImageLimit } from "@/lib/ready-image-limits";

type ReadyImage = { id: string; color: string; slot: number; used: boolean };

export function ReadyImages({ productId, productName }: { productId: string; productName: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number>();

  return <>
    <button type="button" className="secondary ready-images-button" aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
    }}>Imagem pronta{count !== undefined && ` (${count}/${readyImageLimit})`}</button>
    <dialog ref={dialog} className="ready-images-dialog" aria-labelledby="ready-images-title" onClose={() => setOpen(false)}>
      <div className="panel-head">
        <div><h2 id="ready-images-title">Imagem pronta</h2><span>{productName}</span></div>
        <button type="button" className="secondary" onClick={() => dialog.current?.close()}>Fechar</button>
      </div>
      {open && <Gallery productId={productId} onCount={setCount} />}
    </dialog>
  </>;
}

function Gallery({ productId, onCount }: { productId: string; onCount: (count: number) => void }) {
  const url = `/api/products/${encodeURIComponent(productId)}/ready-images`;
  const form = useRef<HTMLFormElement>(null);
  const [images, setImages] = useState<ReadyImage[] | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [replace, setReplace] = useState<ReadyImage | null>(null);
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setImages(data.images);
      setEnabled(data.uploadsEnabled);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Não foi possível carregar a galeria agora.");
    });
    return () => controller.abort();
  }, [url, loadAttempt]);

  useEffect(() => {
    if (images) onCount(images.length);
  }, [images, onCount]);

  function imageUrl(imageId: string, download = false) {
    return `${url}?image=${encodeURIComponent(imageId)}&v=${revision}${download ? "&download=1" : ""}`;
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    if (replace) body.set("replaceId", replace.id);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const image: ReadyImage = data.image;
      setImages((items) => [...(items ?? []).filter((item) => item.id !== image.id), image].sort((a, b) => a.slot - b.slot));
      setRevision((value) => value + 1);
      setReplace(null);
      form.current?.reset();
      setMessage("Imagem salva.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível salvar a imagem.");
    } finally {
      setBusy(false);
    }
  }

  async function markUsed(image: ReadyImage, used: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(imageUrl(image.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ used })
      });
      if (!response.ok) throw new Error();
      setImages((items) => items?.map((item) => item.id === image.id ? { ...item, used } : item) ?? []);
    } catch {
      setMessage("Não foi possível salvar a marcação.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(image: ReadyImage) {
    if (!window.confirm(`Excluir a imagem da cor ${image.color}?`)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(imageUrl(image.id), { method: "DELETE" });
      if (!response.ok) throw new Error((await response.json()).error);
      setImages((items) => items?.filter((item) => item.id !== image.id) ?? []);
      if (selected === image.id) setSelected("");
      if (replace?.id === image.id) setReplace(null);
      setMessage("Imagem excluída.");
    } catch {
      setMessage("Não foi possível excluir a imagem.");
    } finally {
      setBusy(false);
    }
  }

  const preview = images?.find(({ id }) => id === selected);
  const usedCount = images?.filter(({ used }) => used).length ?? 0;
  return <div className="ready-images-body" aria-busy={busy}>
    <div role="status">{message || (!images ? "Carregando imagens..." : !enabled ? "O armazenamento de imagens ainda não foi configurado." : `${images.length}/${readyImageLimit} imagens · ${usedCount} de ${images.length} marcadas como usadas`)}</div>
    {!images && message && <button type="button" className="secondary" onClick={() => { setMessage(""); setLoadAttempt((count) => count + 1); }}>Tentar novamente</button>}
    {preview && <figure className="ready-images-preview">
      <img src={imageUrl(preview.id)} alt={preview.color} />
      <button type="button" className="secondary" onClick={() => setSelected("")}>Fechar ampliação</button>
    </figure>}
    {images && images.length > 0 && <ul className="ready-images-grid">
      {images.map((image) => <li key={image.id}>
        <button type="button" className="ready-image-thumb" aria-label={`Ampliar imagem: ${image.color}`} onClick={() => setSelected(image.id)}>
          <img src={imageUrl(image.id)} alt="" loading="lazy" />
        </button>
        <strong>{image.color}</strong>
        <label className={`ready-image-used${image.used ? " is-used" : ""}`}>
          <input type="checkbox" checked={image.used} disabled={busy} onChange={(event) => markUsed(image, event.currentTarget.checked)} aria-label={`Marcar imagem ${image.color} como usada`} />
          Usada
        </label>
        <div className="ready-image-actions">
          <a href={imageUrl(image.id, true)} download>Baixar cópia</a>
          <button type="button" disabled={!enabled || busy} onClick={() => { setReplace(image); setMessage(""); }}>Substituir</button>
          <button type="button" className="danger" disabled={busy} onClick={() => remove(image)}>Excluir</button>
        </div>
      </li>)}
    </ul>}
    {images && enabled && (images.length < readyImageLimit || replace) && <form key={replace?.id ?? "new"} ref={form} className="ready-image-upload" onSubmit={upload}>
      <label>Cor<input name="color" required maxLength={50} defaultValue={replace?.color ?? ""} disabled={busy} /></label>
      <label>Imagem (JPG, PNG, WebP; até 5 MB)<input name="file" type="file" accept="image/jpeg,image/png,image/webp" required disabled={busy} /></label>
      <button className="primary" disabled={busy}>{busy ? "Enviando..." : replace ? "Salvar substituição" : "Enviar imagem"}</button>
      {replace && <button type="button" className="secondary" disabled={busy} onClick={() => setReplace(null)}>Cancelar</button>}
    </form>}
  </div>;
}

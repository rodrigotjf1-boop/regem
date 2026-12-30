import { ehServidorLocal } from '../../common/modo';
import { ehFotoDaEmpresa } from '../../common/foto-da-empresa';
import { buscarUrlPublica, lerCorpoAte } from '../../common/ssrf-guard';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join, resolve } from 'path';

// Tipo mínimo do arquivo entregue pelo Multer (evita depender de @types/multer).
export interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
  mimetype: string;
  size: number;
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB (alinhado ao limite do FileInterceptor)
/** O teto da foto ou do PDF de um documento: o mesmo das fotos. Quem recebe o arquivo põe este limite no multer. */
export const LIMITE_DO_DOCUMENTO = MAX_BYTES;

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
};

// Segmento de URL das imagens servidas localmente (modo offline/edge).
const LOCAL_PREFIX = '/api/v1/publico/midia/';
// tenant = uuid; arquivo = uuid.ext — trava caminho (sem "..", sem barras extras).
const TENANT_RE = /^[0-9a-fA-F-]{36}$/;
const ARQUIVO_RE = /^[0-9a-fA-F-]{36}\.(jpg|png|webp|gif)$/;
// O documento (`uploadDocumento`) também pode ser PDF. Só para abrir e apagar o que está no disco: a réplica da loja à nuvem é só de imagem.
const DOCUMENTO_RE = /^[0-9a-fA-F-]{36}\.(jpg|png|webp|gif|pdf)$/;

// Detecta o tipo REAL da imagem pelos magic bytes (não confia no mimetype do
// cliente, que é forjável). Retorna o mime canônico ou null se não for imagem.
export function detectarImagem(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  )
    return 'image/png';
  // GIF: "GIF87a" / "GIF89a"
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  // WebP: "RIFF"....(tam)...."WEBP"
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
  return null;
}

@Injectable()
export class MidiaService {
  private cfg() {
    const url = (process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
    const key = process.env.SUPABASE_SERVICE_KEY ?? '';
    const bucket = process.env.SUPABASE_BUCKET ?? 'midia';
    return { url, key, bucket };
  }

  private ehEdge(): boolean {
    return ehServidorLocal();
  }

  temNuvem(): boolean {
    const { url, key } = this.cfg();
    return !!url && !!key;
  }

  async upload(tenantId: string, file?: UploadedFileLike) {
    if (!file) throw new BadRequestException('Arquivo ausente.');

    if (file.size > MAX_BYTES) {
      throw new BadRequestException('Imagem maior que o limite de 8 MB.');
    }
    // Confia no CONTEÚDO (magic bytes), não no mimetype enviado pelo cliente.
    const tipoReal = detectarImagem(file.buffer);
    if (!tipoReal) {
      throw new BadRequestException(
        'Arquivo não é uma imagem válida. Use JPG, PNG, WEBP ou GIF.',
      );
    }
    const ext = MIME_EXT[tipoReal];

    // Modo híbrido (P4): NO EDGE grava LOCAL na hora (instantâneo, offline-first) e
    // o reconciliador (MidiaReconcileProcessor) replica p/ a nuvem depois e reescreve
    // o imagem_ref → o cardápio ONLINE passa a servir a imagem da nuvem. Na NUVEM
    // (SaaS) sobe direto p/ o Supabase.
    if (this.ehEdge()) {
      return this.uploadLocal(tenantId, file, ext, tipoReal);
    }
    if (!this.temNuvem()) {
      // Sem Supabase (dev/edge sem chaves) → disco local.
      return this.uploadLocal(tenantId, file, ext, tipoReal);
    }
    return this.subirSupabase(tenantId, new Uint8Array(file.buffer), tipoReal, ext, file.size);
  }

  /**
   * A foto OU o PDF de um documento (a guia de imposto, o comprovante, o recibo), guardado como as fotos: na pasta da empresa, com o nome
   * opaco, e o tipo pelos bytes. É o único caminho por onde um PDF entra aqui; `upload` e o envio da loja continuam só com imagem.
   * `limite`: só de quem já recebeu o arquivo por outra porta, com o limite dela (o que o escritório do contador manda).
   */
  async uploadDocumento(tenantId: string, buffer?: Buffer, limite = LIMITE_DO_DOCUMENTO) {
    if (!buffer?.length) throw new BadRequestException('Arquivo ausente.');
    if (buffer.length > limite) throw new BadRequestException(`Arquivo maior que o limite de ${Math.floor(limite / (1024 * 1024))} MB.`);
    const pdf = buffer.toString('latin1', 0, 5) === '%PDF-';
    const tipoReal = pdf ? 'application/pdf' : detectarImagem(buffer);
    if (!tipoReal) throw new BadRequestException('Arquivo não é uma foto nem um PDF. Use JPG, PNG, WEBP ou PDF.');
    const ext = pdf ? 'pdf' : MIME_EXT[tipoReal];
    if (this.ehEdge() || !this.temNuvem()) return this.uploadLocal(tenantId, { originalname: '', mimetype: tipoReal, buffer, size: buffer.length }, ext, tipoReal);
    return this.subirSupabase(tenantId, new Uint8Array(buffer), tipoReal, ext, buffer.length);
  }

  // Sobe um buffer para o Supabase Storage e devolve a URL pública. Lança em falha
  // de rede/HTTP (o chamador decide: no edge, o reconciliador tenta de novo depois).
  private async subirSupabase(
    tenantId: string,
    body: Uint8Array,
    mime: string,
    ext: string,
    tamanho: number,
  ) {
    const { url, key, bucket } = this.cfg();
    // Caminho isolado por tenant, nome opaco para não vazar o original.
    const path = `${tenantId}/${randomUUID()}.${ext}`;
    const endpoint = `${url}/storage/v1/object/${bucket}/${path}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        'Content-Type': mime,
        'cache-control': '3600',
        'x-upsert': 'true',
      },
      // Uint8Array é um BodyInit válido em runtime (o tipo genérico não bate).
      body: body as unknown as BodyInit,
    });

    if (!res.ok) {
      const detalhe = await res.text().catch(() => '');
      throw new ServiceUnavailableException(
        `Falha ao enviar mídia (${res.status}). ${detalhe}`.trim(),
      );
    }

    // Bucket público → URL direta e estável.
    const publicUrl = `${url}/storage/v1/object/public/${bucket}/${path}`;
    return { url: publicUrl, path, mime, tamanho };
  }

  // ---- Storage local em disco (modo offline/edge, sem Supabase) ----

  // Pasta raiz das mídias locais. Configurável (edge aponta p/ um caminho estável),
  // padrão = <cwd>/uploads (ex.: backend/uploads em dev). Fora do git (.gitignore).
  private localDir(): string {
    return resolve(process.env.MIDIA_DIR ?? join(process.cwd(), 'uploads'));
  }

  // Base pública das URLs locais. Padrão aponta p/ esta própria API (PORT do .env);
  // no edge, defina MIDIA_PUBLIC_URL com o host/porta acessível na LAN.
  private localBase(): string {
    const b = process.env.MIDIA_PUBLIC_URL?.replace(/\/$/, '');
    if (b) return b;
    return `http://localhost:${process.env.PORT ?? 3000}${LOCAL_PREFIX.slice(0, -1)}`;
  }

  private async uploadLocal(
    tenantId: string,
    file: UploadedFileLike,
    ext: string,
    mime: string,
  ) {
    const nome = `${randomUUID()}.${ext}`;
    const dir = join(this.localDir(), tenantId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, nome), file.buffer);
    const path = `${tenantId}/${nome}`;
    return { url: `${this.localBase()}/${path}`, path, mime, tamanho: file.size };
  }

  // Lê uma imagem (ou o PDF de um documento) local para a rota pública de servir. Valida tenant/arquivo contra
  // path traversal (só uuid + extensão conhecida). 404 se não existir.
  async lerLocal(
    tenant: string,
    arquivo: string,
  ): Promise<{ buffer: Buffer; mime: string }> {
    if (!TENANT_RE.test(tenant) || !DOCUMENTO_RE.test(arquivo)) {
      throw new NotFoundException('Mídia não encontrada.');
    }
    const alvo = join(this.localDir(), tenant, arquivo);
    // Defesa extra: o caminho resolvido tem que ficar dentro da pasta raiz.
    if (!resolve(alvo).startsWith(this.localDir())) {
      throw new NotFoundException('Mídia não encontrada.');
    }
    const buffer = await fs.readFile(alvo).catch(() => {
      throw new NotFoundException('Mídia não encontrada.');
    });
    const ext = arquivo.split('.').pop() ?? '';
    return { buffer, mime: EXT_MIME[ext] ?? 'application/octet-stream' };
  }

  // Apaga um objeto do storage a partir da sua URL pública (rotina de expurgo LGPD). O arquivo que JÁ NÃO EXISTE conta como
  // apagado (ERR-075): o objetivo — ele não estar lá — foi cumprido, e a rotina, que só zera a referência quando o arquivo
  // saiu, não fica presa na mesma foto todo dia.
  async remover(publicUrl: string): Promise<boolean> {
    if (!publicUrl) return false;

    // Mídia local: URL contém o prefixo de servir → apaga o arquivo do disco.
    const li = publicUrl.indexOf(LOCAL_PREFIX);
    if (li >= 0) {
      const rel = publicUrl.slice(li + LOCAL_PREFIX.length); // tenant/arquivo
      const [tenant, arquivo] = rel.split('/');
      if (!tenant || !arquivo || !TENANT_RE.test(tenant) || !DOCUMENTO_RE.test(arquivo)) {
        return false;
      }
      return fs
        .unlink(join(this.localDir(), tenant, arquivo))
        .then(() => true)
        .catch((e: any) => e?.code === 'ENOENT');
    }

    const { url, key, bucket } = this.cfg();
    if (!url || !key) return false;
    const marcador = `/storage/v1/object/public/${bucket}/`;
    const idx = publicUrl.indexOf(marcador);
    if (idx < 0) return false;
    const path = publicUrl.slice(idx + marcador.length);
    const res = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}`, apikey: key },
    }).catch(() => null);
    if (!res) return false; // sem resposta: tenta de novo amanhã
    if (res.ok || res.status === 404) return true;
    // O storage do Supabase responde ao objeto que não existe com 400 e `"statusCode":"404"` no corpo (em várias versões).
    const corpo = res.status === 400 ? await res.text().catch(() => '') : '';
    return /"statusCode"\s*:\s*"?404|not[_ ]?found/i.test(corpo);
  }

  // ---- Reconciliação de mídia local → nuvem (P4, modo híbrido) ----

  // Detecta se a URL aponta p/ uma mídia LOCAL deste edge (arquivo em disco).
  // Devolve {tenant, arquivo} ou null. URLs do Supabase são ignoradas.
  ehUrlLocal(u?: string | null): { tenant: string; arquivo: string } | null {
    if (!u || u.includes('/storage/v1/object/public/')) return null;
    const semQuery = u.split('?')[0].replace(/\/+$/, '');
    const partes = semQuery.split('/');
    const arquivo = partes.pop() ?? '';
    const tenant = partes.pop() ?? '';
    if (!TENANT_RE.test(tenant) || !ARQUIVO_RE.test(arquivo)) return null;
    return { tenant, arquivo };
  }

  // Replica uma mídia local p/ a nuvem (Supabase) e devolve a URL pública nova.
  // Usado pelo reconciliador do edge. null = não é local / sem nuvem / arquivo sumiu.
  // Apaga o arquivo local após subir com sucesso (a ref passa a apontar p/ a nuvem).
  async reconciliarParaNuvem(localUrl: string): Promise<string | null> {
    if (!this.temNuvem()) return null;
    const loc = this.ehUrlLocal(localUrl);
    if (!loc) return null;
    let img: { buffer: Buffer; mime: string };
    try {
      img = await this.lerLocal(loc.tenant, loc.arquivo);
    } catch {
      return null; // arquivo não existe mais — nada a reconciliar
    }
    const ext = loc.arquivo.split('.').pop() ?? 'jpg';
    const novo = await this.subirSupabase(
      loc.tenant,
      new Uint8Array(img.buffer),
      img.mime,
      ext,
      img.buffer.length,
    );
    await fs.unlink(join(this.localDir(), loc.tenant, loc.arquivo)).catch(() => {});
    return novo.url;
  }

  // ---- P4 seguro: replicação via NUVEM (edge NÃO tem a service key) ----

  private cloudCfg() {
    return {
      cloud: (process.env.CLOUD_API ?? '').replace(/\/$/, ''),
      token: process.env.SYNC_TOKEN ?? '',
    };
  }
  temCloud(): boolean {
    const { cloud, token } = this.cloudCfg();
    return !!cloud && !!token;
  }

  // EDGE: replica a mídia local para a nuvem SEM a service key aqui — posta o
  // arquivo (multipart, x-sync-token) no endpoint da nuvem, que sobe ao Supabase e
  // devolve a URL pública. Apaga o local no sucesso. null = nada a fazer / offline.
  async replicarViaNuvem(localUrl: string): Promise<string | null> {
    const { cloud, token } = this.cloudCfg();
    if (!cloud || !token) return null;
    const loc = this.ehUrlLocal(localUrl);
    if (!loc) return null;
    let img: { buffer: Buffer; mime: string };
    try {
      img = await this.lerLocal(loc.tenant, loc.arquivo);
    } catch {
      return null; // arquivo sumiu
    }
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(img.buffer)], { type: img.mime }), loc.arquivo);
      const res = await fetch(`${cloud}/midia/edge/upload`, {
        method: 'POST',
        headers: { 'x-sync-token': token },
        body: form,
      });
      if (!res.ok) return null;
      const j: any = await res.json();
      if (!j?.url) return null;
      await fs.unlink(join(this.localDir(), loc.tenant, loc.arquivo)).catch(() => {});
      return j.url;
    } catch {
      return null; // offline / erro — tenta no próximo ciclo
    }
  }

  // CLOUD: recebe o buffer vindo do edge e sobe ao Supabase (a service key fica SÓ
  // aqui). Revalida o conteúdo (magic bytes). tenantId vem do sync token.
  async uploadBuffer(tenantId: string, buffer?: Buffer) {
    if (!buffer?.length) throw new BadRequestException('Imagem ausente.');
    if (buffer.length > MAX_BYTES) throw new BadRequestException('Imagem maior que o limite de 8 MB.');
    const tipoReal = detectarImagem(buffer);
    if (!tipoReal) throw new BadRequestException('Arquivo não é uma imagem válida.');
    if (!this.temNuvem()) {
      throw new ServiceUnavailableException('Storage da nuvem não configurado.');
    }
    const ext = MIME_EXT[tipoReal];
    return this.subirSupabase(tenantId, new Uint8Array(buffer), tipoReal, ext, buffer.length);
  }

  // ---- Pasta com caminho FIXO (o cardápio em imagem, 11/12/2026) ----
  // O upload comum dá um nome aleatório (a foto do produto, a do ponto). O cardápio em imagem precisa achar de novo o que já
  // desenhou: as folhas ficam em `<empresa>/<assunto>/<id>/`, com o nome que o chamador dá (a impressão digital do conteúdo),
  // e a pasta se lista e se limpa. Só na nuvem com o armazenamento configurado; o caminho é conferido aqui (nada de "..").

  private pastaFixaOk(pasta: string): boolean {
    return /^[0-9a-fA-F-]{36}\/[a-z0-9-]{3,40}\/[0-9a-fA-F-]{36}$/.test(String(pasta ?? ''));
  }

  private arquivoFixoOk(arquivo: string): boolean {
    return /^[a-z0-9-]{1,80}\.png$/.test(String(arquivo ?? ''));
  }

  private exigirPastaNaNuvem(pasta: string) {
    if (this.ehEdge() || !this.temNuvem()) throw new ServiceUnavailableException('O armazenamento de imagens da nuvem não está configurado.');
    if (!this.pastaFixaOk(pasta)) throw new BadRequestException('Pasta inválida.');
    return this.cfg();
  }

  /** O endereço público de um arquivo da pasta (o bucket é público). */
  urlNaPasta(pasta: string, arquivo: string): string {
    const { url, bucket } = this.cfg();
    return `${url}/storage/v1/object/public/${bucket}/${pasta}/${arquivo}`;
  }

  /** Sobe o PNG com o nome dado (por cima, se já existe) e devolve o endereço público. Lança na recusa. */
  async subirNaPasta(pasta: string, arquivo: string, png: Buffer): Promise<string> {
    const { url, key, bucket } = this.exigirPastaNaNuvem(pasta);
    if (!this.arquivoFixoOk(arquivo)) throw new BadRequestException('Nome de arquivo inválido.');
    if (!png?.length || png.length > MAX_BYTES || detectarImagem(png) !== 'image/png') throw new BadRequestException('Imagem PNG inválida.');
    const res = await fetch(`${url}/storage/v1/object/${bucket}/${pasta}/${arquivo}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        'Content-Type': 'image/png',
        // O nome muda com o conteúdo: a mesma URL é sempre a mesma imagem.
        'cache-control': 'max-age=604800',
        'x-upsert': 'true',
      },
      body: new Uint8Array(png) as unknown as BodyInit,
    });
    if (!res.ok) {
      const detalhe = await res.text().catch(() => '');
      throw new ServiceUnavailableException(`Falha ao guardar a imagem (${res.status}). ${detalhe.slice(0, 150)}`.trim());
    }
    return this.urlNaPasta(pasta, arquivo);
  }

  /**
   * Os arquivos da pasta (até 100), com a última gravação (ms; null se o armazenamento não disse). Lança se não deu para ler —
   * quem chama decide (o cardápio desenha de novo); "não li" nunca vira "pasta vazia" para apagar.
   */
  async listarPasta(pasta: string): Promise<{ nome: string; gravadoEm: number | null }[]> {
    const { url, key, bucket } = this.exigirPastaNaNuvem(pasta);
    const res = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: pasta, limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new ServiceUnavailableException(`Falha ao listar as imagens (${res.status}).`);
    const lista: any = await res.json();
    if (!Array.isArray(lista)) throw new ServiceUnavailableException('Falha ao listar as imagens (resposta sem lista).');
    return lista
      .filter((o: any) => typeof o?.name === 'string' && this.arquivoFixoOk(o.name))
      .map((o: any) => {
        const t = Date.parse(String(o?.updated_at ?? o?.created_at ?? ''));
        return { nome: o.name as string, gravadoEm: Number.isFinite(t) ? t : null };
      });
  }

  /** Apaga arquivos da pasta (os nomes conferidos). Lança na recusa; o que já não existe conta como apagado. */
  async apagarDaPasta(pasta: string, arquivos: string[]): Promise<void> {
    const { url, key, bucket } = this.exigirPastaNaNuvem(pasta);
    const nomes = arquivos.filter((a) => this.arquivoFixoOk(a));
    if (!nomes.length) return;
    const res = await fetch(`${url}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: nomes.map((n) => `${pasta}/${n}`) }),
    });
    if (!res.ok && res.status !== 404) throw new ServiceUnavailableException(`Falha ao apagar as imagens antigas (${res.status}).`);
  }

  /**
   * CLOUD: lê uma imagem parada JÁ guardada na mídia DESTA empresa, pelo endereço público que o upload devolveu. O endereço
   * vem da tela, então só serve o da pasta da própria empresa com o nome que o upload gera; a leitura vai ao Storage pela
   * configuração, nunca pelo texto recebido. `null`: o endereço não é da empresa (ou o arquivo não é imagem parada).
   */
  async lerDaEmpresa(tenantId: string, endereco: unknown, maxBytes: number): Promise<{ buffer: Buffer; mime: string } | null> {
    const { url, key, bucket } = this.cfg();
    if (!url || !key || typeof endereco !== 'string' || !TENANT_RE.test(tenantId)) return null;
    const prefixo = `${url}/storage/v1/object/public/${bucket}/${tenantId}/`;
    if (!endereco.startsWith(prefixo)) return null;
    const arquivo = endereco.slice(prefixo.length);
    if (!ARQUIVO_RE.test(arquivo) || arquivo.endsWith('.gif')) return null;
    let res: Response;
    try {
      res = await fetch(`${url}/storage/v1/object/${bucket}/${tenantId}/${arquivo}`, {
        headers: { Authorization: `Bearer ${key}`, apikey: key },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceUnavailableException('Não deu para ler a imagem agora. Tente de novo.');
    }
    if (res.status === 400 || res.status === 404) return null;
    if (!res.ok) throw new ServiceUnavailableException('Não deu para ler a imagem agora. Tente de novo.');
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length || buffer.length > maxBytes) return null;
    const mime = detectarImagem(buffer);
    return mime && mime !== 'image/gif' ? { buffer, mime } : null;
  }

  /**
   * Os bytes de uma foto DESTA empresa, nas duas pontas: do disco, quando ela foi tirada neste servidor e ainda não subiu; senão, da nuvem. O
   * servidor da loja não tem a chave do armazenamento e busca pelo endereço público. `null`: não é foto da empresa, não existe ou passou do teto.
   */
  async abrirDaEmpresa(tenantId: string, ref: unknown, maxBytes: number): Promise<{ buffer: Buffer; mime: string } | null> {
    if (!ehFotoDaEmpresa(ref, tenantId)) return null;
    const local = this.ehUrlLocal(ref);
    let buffer: Buffer | null = null;
    if (local) buffer = (await this.lerLocal(local.tenant, local.arquivo).catch(() => null))?.buffer ?? null;
    else if (this.temNuvem()) return this.lerDaEmpresa(tenantId, ref, maxBytes);
    else {
      const res = await buscarUrlPublica(ref, { signal: AbortSignal.timeout(10_000) });
      if (res?.ok) buffer = await lerCorpoAte(res, maxBytes);
      else await res?.body?.cancel().catch(() => undefined);
    }
    if (!buffer?.length || buffer.length > maxBytes) return null;
    const mime = detectarImagem(buffer);
    return mime && mime !== 'image/gif' ? { buffer, mime } : null;
  }
}

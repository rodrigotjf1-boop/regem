'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  apiBase,
  clearToken,
  medirServidor,
  setToken,
} from '@/lib/api';
import { conferirPin, estadoDoServidor, falhaDoServidor } from './pin-do-ponto';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { bloqueioDaLoja, bloqueioDaRecusa, pontoNaLoja, type BloqueioDoPonto, type MarcacaoNaoGravada } from '@/lib/ponto-oficial';
import { AvisoNoTerminal, NaoGravadasNoTerminal } from '@/components/ponto-oficial/aviso-no-terminal';

/* eslint-disable @typescript-eslint/no-explicit-any */
const CFG_KEY = 'regen_terminal';
// O último aviso do ponto oficial que o PIN trouxe (PS-4), guardado no aparelho como o pareamento: a tela de descanso o mostra
// também depois de recarregar a página. É um aviso de tela, não dado de negócio; vale só para a loja pareada e o próximo PIN
// atualiza (ou apaga).
const AVISO_KEY = 'regen_terminal_aviso';
function lerAvisoGuardado(unidadeId: string): BloqueioDoPonto | null {
  try {
    const a = JSON.parse(localStorage.getItem(AVISO_KEY) ?? 'null');
    if (!a || a.unidadeId !== unidadeId) return null;
    return bloqueioDaLoja(pontoNaLoja({ codigo: a.codigo, frase: a.frase, pontoNaSecullumDesde: a.desde }));
  } catch {
    return null;
  }
}
function guardarAviso(unidadeId: string, b: BloqueioDoPonto | null) {
  try {
    if (b) localStorage.setItem(AVISO_KEY, JSON.stringify({ unidadeId, codigo: b.codigo, frase: b.frase, desde: b.desde }));
    else localStorage.removeItem(AVISO_KEY);
  } catch {
    /* sem o aparelho guardar, o aviso fica só até recarregar */
  }
}

const PUNCH = [
  { tipo: 'entrada', label: 'ENTRADA', sub: 'Início da jornada', primary: true },
  { tipo: 'intervalo_inicio', label: 'INTERVALO', sub: 'Pausa para refeição' },
  { tipo: 'intervalo_fim', label: 'RETORNO', sub: 'Fim do intervalo' },
  { tipo: 'saida', label: 'SAÍDA', sub: 'Fim da jornada' },
];
const TIPO_NOME: Record<string, string> = {
  entrada: 'ENTRADA',
  saida: 'SAÍDA',
  intervalo_inicio: 'INÍCIO DE INTERVALO',
  intervalo_fim: 'FIM DE INTERVALO',
};
const TIPO_CURTO: Record<string, string> = {
  entrada: 'Entrada',
  saida: 'Saída',
  intervalo_inicio: 'Intervalo',
  intervalo_fim: 'Retorno',
};

function pad(n: number) {
  return String(n).padStart(2, '0');
}
function iniciais(nome: string) {
  return nome
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
}

export default function TerminalPontoPage() {
  const [cfg, setCfg] = useState<{ unidadeId: string; unidadeNome: string } | null>(
    null,
  );
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(new Date());
  const [online, setOnline] = useState(true);
  // A API respondeu na última medição? null = ainda não medida (não é "online" — V37/V153). Só a leitura mais nova pinta
  // (`vezDoServidor`): um ping antigo que volta depois da resposta do PIN não desfaz o que ela mostrou.
  const [servidor, setServidor] = useState<boolean | null>(null);
  const vezDoServidor = useRef(0);
  const anotarServidor = useCallback((respondeu: boolean) => {
    vezDoServidor.current++;
    setServidor(respondeu);
  }, []);

  const [step, setStep] = useState<'pin' | 'emp' | 'receipt'>('pin');
  const [pin, setPin] = useState('');
  const [colab, setColab] = useState<any>(null);
  const [comp, setComp] = useState<any>(null);
  const [erro, setErro] = useState('');
  const [recentes, setRecentes] = useState<any[]>([]);
  // O ponto oficial (PS-4): o terminal não tem leitura antes do PIN (o pareamento guarda só a loja). A resposta do PIN diz se a
  // loja bate o ponto na Secullum (ou saiu dela com o ponto do Regem desligado) — o aviso entra no lugar dos botões — e as
  // marcações da pessoa guardadas sem internet que não foram gravadas. A tela de descanso guarda o último aviso (só na memória
  // da página) e mantém o PIN à mão: o próximo PIN atualiza. A recusa 409 da marcação também liga o aviso.
  const [bloqueio, setBloqueio] = useState<BloqueioDoPonto | null>(null);
  const [ultimoBloqueio, setUltimoBloqueio] = useState<BloqueioDoPonto | null>(null);
  const [naoGravadas, setNaoGravadas] = useState<MarcacaoNaoGravada[]>([]);
  const [countdown, setCountdown] = useState(6);
  const cdRef = useRef<any>(null);

  // Foto no ponto (LGPD): opt-in por marcação.
  const [comFoto, setComFoto] = useState(false);
  const [camErro, setCamErro] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // pareamento
  const [pEmail, setPEmail] = useState('');
  const [pSenha, setPSenha] = useState('');
  const [pUnidades, setPUnidades] = useState<any[] | null>(null);
  const [pErro, setPErro] = useState('');
  const [pBusy, setPBusy] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const c = JSON.parse(raw);
        setCfg(c);
        if (c?.unidadeId) setUltimoBloqueio(lerAvisoGuardado(c.unidadeId));
      }
    } catch {
      /* ignore */
    }
    setReady(true);
    clearToken(); // terminal não mantém sessão de usuário
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // A medição do servidor: o ping da API ao abrir, a cada 30 s e quando a rede volta (a rede do navegador não diz se a API
  // está no ar).
  useEffect(() => {
    let vivo = true;
    const medir = async () => {
      const vez = ++vezDoServidor.current;
      const r = await medirServidor();
      if (vivo && vez === vezDoServidor.current) setServidor(r.ok);
    };
    const upd = () => {
      setOnline(navigator.onLine);
      void medir();
    };
    upd();
    const t = setInterval(() => void medir(), 30_000);
    window.addEventListener('online', upd);
    window.addEventListener('offline', upd);
    return () => {
      vivo = false;
      clearInterval(t);
      window.removeEventListener('online', upd);
      window.removeEventListener('offline', upd);
    };
  }, []);
  const conexao = estadoDoServidor(online, servidor);

  const voltarPin = useCallback(() => {
    if (cdRef.current) clearInterval(cdRef.current);
    clearToken();
    setStep('pin');
    setPin('');
    setColab(null);
    setComp(null);
    setErro('');
    setComFoto(false); // consentimento é por sessão de marcação
    setBloqueio(null);
    setNaoGravadas([]);
  }, []);

  // Liga/desliga a câmera conforme o consentimento, na tela de marcação.
  useEffect(() => {
    let cancelado = false;
    const parar = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    async function ligar() {
      setCamErro('');
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false,
        });
        if (cancelado) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) videoRef.current.srcObject = s;
      } catch {
        setCamErro('Câmera indisponível — você pode marcar sem foto.');
        setComFoto(false);
      }
    }
    if (comFoto && step === 'emp') ligar();
    else parar();
    return () => {
      cancelado = true;
      parar();
    };
  }, [comFoto, step]);

  // ---- pareamento ----
  async function parearLogin(e: React.FormEvent) {
    e.preventDefault();
    setPErro('');
    setPBusy(true);
    try {
      const res: any = await api.login(pEmail, pSenha);
      setToken(res.access_token);
      const cat = res.user?.categoria;
      if (cat !== 'presidente' && cat !== 'gerente') {
        clearToken();
        throw new Error('Apenas presidente/gerente pode parear o terminal.');
      }
      setPUnidades(await api.unidades());
    } catch (err) {
      setPErro(err instanceof Error ? err.message : 'Falha no login');
    } finally {
      setPBusy(false);
    }
  }
  function escolherUnidade(u: any) {
    const c = { unidadeId: u.id, unidadeNome: u.nome };
    localStorage.setItem(CFG_KEY, JSON.stringify(c));
    clearToken();
    setCfg(c);
    setPUnidades(null);
    setPEmail('');
    setPSenha('');
  }
  function desparear() {
    localStorage.removeItem(CFG_KEY);
    guardarAviso('', null);
    setUltimoBloqueio(null);
    clearToken();
    setCfg(null);
  }

  // ---- PIN → identificação ----
  function key(d: string) {
    setErro('');
    setPin((p) => (p.length >= 6 ? p : p + d));
  }
  async function confirmarPin() {
    if (pin.length < 4) {
      setErro('PIN de 4 a 6 dígitos.');
      return;
    }
    // Sem resposta, 5xx ou resposta sem a sessão: "não consegui falar com o servidor" e o indicador vira offline — não
    // "PIN inválido" (defeito do Ponto, rodada 5 do edge). O 401 não passa pelo `req` (que o trata como sessão expirada).
    const r = await conferirPin(apiBase(), cfg!.unidadeId, pin);
    if (!r.ok) {
      anotarServidor(r.falha.tipo !== 'servidor');
      setErro(r.falha.mensagem);
      setPin('');
      return;
    }
    anotarServidor(true);
    const res = r.sessao;
    setToken(res.access_token);
    setColab({
      nome: res.nome ?? 'Colaborador',
      matricula: res.matricula,
      colaboradorId: res.user?.colaboradorId,
    });
    // A loja do terminal no ponto oficial: "não leu" (os dois nulos) não muda o último aviso nem tira os botões.
    const p = pontoNaLoja(res);
    const b = bloqueioDaLoja(p);
    setBloqueio(b);
    if (p.pontoNaSecullum !== null || p.pontoDoRegemDesligado !== null) {
      setUltimoBloqueio(b);
      guardarAviso(cfg!.unidadeId, b);
    }
    setNaoGravadas(p.marcacoesNaoGravadas);
    setStep('emp');
    setPin('');
  }

  // Captura um frame do vídeo, envia ao storage e devolve a URL pública.
  async function capturarFoto(): Promise<string | undefined> {
    const v = videoRef.current;
    if (!v || !streamRef.current) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth || 320;
    canvas.height = v.videoHeight || 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((res) =>
      canvas.toBlob((b) => res(b), 'image/jpeg', 0.8),
    );
    if (!blob) return undefined;
    const file = new File([blob], 'ponto.jpg', { type: 'image/jpeg' });
    const r = await api.upload(file);
    return r.url;
  }

  // ---- marcação ----
  async function marcar(tipo: string) {
    setErro('');
    try {
      let fotoRef: string | undefined;
      let consentimentoLgpd = false;
      if (comFoto) {
        fotoRef = await capturarFoto();
        consentimentoLgpd = !!fotoRef;
      }
      const c: any = await api.marcarPonto({
        tipo,
        origem: 'terminal',
        // A loja pareada (o contrato da parte 2, PS-4): a porta confere o ponto oficial e o módulo pela loja do terminal.
        unidadeId: cfg!.unidadeId,
        fotoRef,
        consentimentoLgpd,
      });
      setComp(c);
      setRecentes((r) =>
        [
          { nome: c.colaboradorNome, tipo, marcadoEm: c.marcadoEm },
          ...r,
        ].slice(0, 8),
      );
      clearToken();
      setStep('receipt');
      setCountdown(6);
      cdRef.current = setInterval(() => {
        setCountdown((s) => {
          if (s <= 1) {
            voltarPin();
            return 6;
          }
          return s - 1;
        });
      }, 1000);
    } catch (err) {
      // A loja passou a bater o ponto na Secullum (ou saiu dela com o ponto desligado): o aviso no lugar dos botões.
      const recusa = bloqueioDaRecusa(err);
      if (recusa) {
        setBloqueio(recusa);
        setUltimoBloqueio(recusa);
        guardarAviso(cfg!.unidadeId, recusa);
        return;
      }
      if (falhaDoServidor(err)) anotarServidor(false); // a marcação não chegou: o topo não segue "online"
      setErro(err instanceof Error ? err.message : 'Erro ao marcar');
    }
  }

  const bg = '#0F2230';
  if (!ready)
    return <div style={{ background: bg }} className="min-h-dvh" />;

  // ===== PAREAMENTO =====
  if (!cfg) {
    return (
      <div
        style={{ background: bg }}
        className="grid min-h-dvh place-items-center p-6 text-[#EAF2F7]"
      >
        <div className="w-full max-w-sm rounded-2xl border border-[#2A495C] bg-[#16303F] p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-lg border border-[#E2A340] font-extrabold text-[#E2A340]">
              R
            </div>
            <div>
              <p className="font-bold">
                REGEM <span className="text-[#E2A340]">PONTO</span>
              </p>
              <p className="text-[10px] uppercase tracking-[.14em] text-[#8FAABB]">
                Parear terminal
              </p>
            </div>
          </div>

          {!pUnidades ? (
            <form onSubmit={parearLogin} className="space-y-3">
              <p className="text-sm text-[#8FAABB]">
                Um gestor faz login uma vez para vincular este dispositivo a uma
                unidade.
              </p>
              {/* Terminal compartilhado: o navegador não preenche o login do gestor. */}
              <input
                type="email"
                placeholder="E-mail do gestor"
                autoComplete="off"
                value={pEmail}
                onChange={(e) => setPEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-[#2A495C] bg-[#1D3B4D] px-3 py-2.5 text-sm outline-none focus:border-[#4AA8E0]"
              />
              <input
                type="password"
                placeholder="Senha"
                autoComplete="new-password"
                value={pSenha}
                onChange={(e) => setPSenha(e.target.value)}
                required
                className="w-full rounded-lg border border-[#2A495C] bg-[#1D3B4D] px-3 py-2.5 text-sm outline-none focus:border-[#4AA8E0]"
              />
              {pErro && <p className="text-sm text-[#FF5A4E]">{pErro}</p>}
              <button
                type="submit"
                disabled={pBusy}
                className="w-full rounded-lg bg-[#E2A340] py-2.5 font-bold text-[#0F2230] disabled:opacity-60"
              >
                {pBusy ? 'Entrando…' : 'Continuar'}
              </button>
            </form>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-[#8FAABB]">Escolha a unidade deste terminal:</p>
              {pUnidades.length === 0 && (
                <p className="text-sm text-[#FFB13D]">
                  Nenhuma unidade cadastrada.
                </p>
              )}
              {pUnidades.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => escolherUnidade(u)}
                  className="w-full rounded-lg border border-[#2A495C] bg-[#1D3B4D] px-3 py-2.5 text-left text-sm hover:border-[#4AA8E0]"
                >
                  {u.nome}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ===== TERMINAL =====
  return (
    <div
      style={{ background: bg }}
      className="flex min-h-dvh flex-col text-[#EAF2F7]"
    >
      <header className="flex items-center gap-3 border-b border-[#2A495C] px-6 py-3.5">
        <div className="grid h-9 w-9 place-items-center rounded-lg border border-[#E2A340] font-extrabold text-[#E2A340]">
          R
        </div>
        <div>
          <p className="font-bold leading-tight">
            REGEM <span className="text-[#E2A340]">PONTO</span>
          </p>
          <p className="text-[10px] uppercase tracking-[.12em] text-[#8FAABB]">
            {cfg.unidadeNome}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span
            className="flex items-center gap-2 rounded-lg border border-[#2A495C] bg-[#16303F] px-3 py-1.5 text-xs font-semibold"
            style={{ color: conexao.ok ? '#19C08F' : '#FFB13D' }}
            role="status"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: conexao.ok ? '#19C08F' : '#FFB13D' }}
            />
            {conexao.texto}
          </span>
          <button
            type="button"
            onClick={desparear}
            className="rounded-lg border border-[#2A495C] px-2.5 py-1.5 text-xs text-[#8FAABB] hover:text-[#EAF2F7]"
          >
            Desparear
          </button>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1100px] flex-1 grid-cols-1 md:grid-cols-[1fr_360px]">
        <main className="flex flex-col items-center justify-center px-6 py-8 text-center">
          <div className="font-mono text-6xl font-bold leading-none sm:text-7xl">
            {pad(now.getHours())}:{pad(now.getMinutes())}:{pad(now.getSeconds())}
          </div>
          <p className="mb-6 mt-2 capitalize text-[#8FAABB]">
            {now.toLocaleDateString('pt-BR', {
              weekday: 'long',
              day: '2-digit',
              month: 'long',
              year: 'numeric',
            })}
          </p>

          {step === 'pin' && (
            <div className="flex flex-col items-center">
              {ultimoBloqueio && (
                <div className="mb-5 w-full">
                  <AvisoNoTerminal bloqueio={ultimoBloqueio} compacto />
                </div>
              )}
              <div className="mb-5 flex justify-center gap-3">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <span
                    key={i}
                    className="h-3.5 w-3.5 rounded-full border-2"
                    style={{
                      borderColor: i < pin.length ? '#19C08F' : '#8FAABB',
                      background: i < pin.length ? '#19C08F' : 'transparent',
                    }}
                  />
                ))}
              </div>
              <div className="grid grid-cols-3 gap-3">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => key(n)}
                    className="h-16 w-20 rounded-2xl border border-[#2A495C] bg-[#16303F] font-mono text-2xl font-bold hover:bg-[#1D3B4D] active:scale-95"
                  >
                    {n}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPin((p) => p.slice(0, -1))}
                  className="h-16 w-20 rounded-2xl border border-[#2A495C] bg-[#16303F] text-xl hover:bg-[#1D3B4D]"
                >
                  ⌫
                </button>
                <button
                  type="button"
                  onClick={() => key('0')}
                  className="h-16 w-20 rounded-2xl border border-[#2A495C] bg-[#16303F] font-mono text-2xl font-bold hover:bg-[#1D3B4D] active:scale-95"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={confirmarPin}
                  className="h-16 w-20 rounded-2xl bg-[#19C08F] font-display font-bold text-[#04241A] active:scale-95"
                >
                  OK
                </button>
              </div>
              {erro && <p className="mt-4 text-sm text-[#FF5A4E]">{erro}</p>}
              <p className="mt-4 text-xs text-[#8FAABB]">
                {ultimoBloqueio ? 'Digite seu PIN para conferir as suas marcações guardadas' : 'Digite seu PIN (4 a 6 dígitos)'}
              </p>
            </div>
          )}

          {step === 'emp' && colab && (
            <div className="flex flex-col items-center gap-2">
              <div className="grid h-24 w-24 place-items-center rounded-full border-4 border-[#19C08F] bg-gradient-to-br from-[#2C6E9B] to-[#4AA8E0] font-display text-3xl font-extrabold">
                {iniciais(colab.nome)}
              </div>
              <p className="font-display text-2xl font-extrabold">{colab.nome}</p>
              {colab.matricula && (
                <p className="text-sm text-[#8FAABB]">
                  Matrícula {colab.matricula}
                </p>
              )}
              {naoGravadas.length > 0 && (
                <div className="mt-3 flex w-full justify-center">
                  <NaoGravadasNoTerminal lista={naoGravadas} nome={colab.nome ?? null} hoje={hojeNaLoja()} />
                </div>
              )}
              {bloqueio ? (
                <div className="mt-3 flex w-full justify-center">
                  <AvisoNoTerminal bloqueio={bloqueio} />
                </div>
              ) : (
              <>
              <label className="mt-3 flex items-center gap-2 text-sm text-[#8FAABB]">
                <input
                  type="checkbox"
                  checked={comFoto}
                  onChange={(e) => setComFoto(e.target.checked)}
                  className="h-4 w-4 accent-[#19C08F]"
                />
                Registrar com foto (LGPD)
              </label>
              {comFoto && (
                <div className="flex flex-col items-center gap-1">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-32 w-32 rounded-xl border border-[#2A495C] object-cover"
                  />
                  <p className="max-w-xs text-center text-[11px] text-[#5E7B8E]">
                    Ao marcar, sua foto é registrada e retida por 90 dias (LGPD).
                    Desmarque para marcar sem foto.
                  </p>
                </div>
              )}
              {camErro && (
                <p className="text-[11px] text-[#FF5A4E]">{camErro}</p>
              )}

              <div className="mt-4 grid w-full max-w-md grid-cols-2 gap-3">
                {PUNCH.map((b) => (
                  <button
                    key={b.tipo}
                    type="button"
                    onClick={() => marcar(b.tipo)}
                    className="rounded-2xl border border-[#2A495C] px-3 py-5 font-display font-extrabold tracking-wide active:scale-95"
                    style={
                      b.primary
                        ? { background: '#19C08F', color: '#04241A' }
                        : { background: '#16303F' }
                    }
                  >
                    {b.label}
                    <span
                      className="mt-1 block text-[11px] font-medium"
                      style={{ color: b.primary ? '#04553D' : '#8FAABB' }}
                    >
                      {b.sub}
                    </span>
                  </button>
                ))}
              </div>
              </>
              )}
              {erro && <p className="mt-3 text-sm text-[#FF5A4E]">{erro}</p>}
              <button
                type="button"
                onClick={voltarPin}
                className="mt-4 text-sm text-[#8FAABB] underline"
              >
                {bloqueio ? 'Voltar' : 'Não sou eu · voltar'}
              </button>
            </div>
          )}

          {step === 'receipt' && comp && (
            <div className="flex flex-col items-center">
              <div className="mb-4 grid h-20 w-20 place-items-center rounded-full bg-[#19C08F] text-4xl text-[#04241A]">
                ✓
              </div>
              <div className="w-full max-w-sm rounded-2xl bg-[#F7F9FA] p-5 text-left text-[#0F2230] shadow-2xl">
                <p className="border-b border-dashed border-[#B9C6CE] pb-2 text-center font-display font-extrabold tracking-wide">
                  COMPROVANTE DE MARCAÇÃO
                </p>
                {[
                  ['Colaborador', comp.colaboradorNome],
                  ['Tipo', TIPO_NOME[comp.tipo] ?? comp.tipo],
                  [
                    'Data / Hora',
                    new Date(comp.marcadoEm).toLocaleString('pt-BR'),
                  ],
                  ['NSR', String(comp.nsr).padStart(9, '0')],
                  ['Terminal', cfg.unidadeNome],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between py-1 text-sm">
                    <span className="text-[#5E7482]">{k}</span>
                    <span className="font-mono text-xs font-bold">{v}</span>
                  </div>
                ))}
                <p className="mt-2 truncate border-t border-dashed border-[#B9C6CE] pt-2 text-center font-mono text-[10px] text-[#5E7482]">
                  hash {comp.hash}
                </p>
              </div>
              <p className="mt-4 text-sm text-[#8FAABB]">
                Voltando ao início em {countdown}…
              </p>
            </div>
          )}
        </main>

        <aside className="border-t border-[#2A495C] p-6 md:border-l md:border-t-0">
          <p className="mb-3 font-display text-[11px] font-bold uppercase tracking-[.14em] text-[#8FAABB]">
            Últimas marcações neste terminal
          </p>
          {recentes.length === 0 ? (
            <p className="text-sm text-[#8FAABB]">Nenhuma ainda nesta sessão.</p>
          ) : (
            <div className="space-y-1">
              {recentes.map((m, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 border-b border-[#2A495C] py-2 last:border-0"
                >
                  <div className="grid h-8 w-8 flex-none place-items-center rounded-full bg-[#0E7C66] text-[11px] font-bold">
                    {iniciais(m.nome ?? '?')}
                  </div>
                  <p className="flex-1 truncate text-sm font-semibold">
                    {m.nome}
                  </p>
                  <div className="text-right">
                    <p className="font-mono text-sm font-bold">
                      {pad(new Date(m.marcadoEm).getHours())}:
                      {pad(new Date(m.marcadoEm).getMinutes())}
                    </p>
                    <p className="text-[10px] uppercase text-[#19C08F]">
                      {TIPO_CURTO[m.tipo] ?? m.tipo}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
          {conexao.semConexao && (
            <p className="mt-4 rounded-lg border border-[#FFB13D]/40 bg-[#FFB13D]/10 p-3 text-xs text-[#FFB13D]">
              ⚠️ Sem conexão — reconecte para registrar marcações.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiPagina } from '@/lib/api-pacote-publico';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { quandoFoi, type Aberta, type AbertaComPapel, type CodigoNaPagina, type ConferenciaNaPagina, type LinkDoPapel, type LinkNaPagina } from '@/lib/pacote-contador';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';

// O QUE A PÁGINA DO ESCRITÓRIO MOSTRA ANTES DE ABRIR (PC-3): o código do WhatsApp, a conferência de um contato novo e o link que não abre mais. O código sai com um toque,
// nunca sozinho: o antivírus do e-mail abre o endereço antes da pessoa.

/** O que a recusa muda na página inteira. Nulo: ela já tratou. Texto: a frase para mostrar aqui. */
export type Recusar = (e: unknown, padrao: string) => string | null;

/** `focar`: a tela mudou por uma ação da pessoa, e o leitor de tela começa por aqui. */
export function Titulo({ focar = false, children }: { focar?: boolean; children: React.ReactNode }) {
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focar) titulo.current?.focus();
  }, [focar]);
  return (
    <h1 ref={titulo} tabIndex={-1} className="break-words font-display text-xl font-bold outline-none">
      {children}
    </h1>
  );
}
export function Cartao({ titulo, focar, children }: { titulo: string; focar?: boolean; children: React.ReactNode }) {
  return (
    <section className="min-w-0 max-w-xl space-y-4 rounded-lg border border-border bg-card p-4 text-sm sm:p-5">
      <Titulo focar={focar}>{titulo}</Titulo>
      {children}
    </section>
  );
}

const Erro = ({ id, children }: { id: string; children: string }) =>
  children ? (
    <p id={id} role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
      {children}
    </p>
  ) : null;
const Dica = ({ id, children }: { id?: string; children: React.ReactNode }) => (
  <p id={id} className={`break-words text-xs ${texto2}`}>
    {children}
  </p>
);

/** Só os seis números: quem cola o código com espaço ou hífen no meio também entra. */
const soOsNumeros = (v: string): string => v.replace(/\D/g, '').slice(0, 6);

function CampoDoCodigo({ id, rotulo, valor, aoMudar, descrito, campo }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; descrito: string; campo?: React.Ref<HTMLInputElement> }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input
        ref={campo}
        id={id}
        value={valor}
        onChange={(e) => aoMudar(soOsNumeros(e.target.value))}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={12}
        aria-describedby={descrito}
        className="max-w-48 font-mono text-lg tracking-widest"
      />
    </div>
  );
}

/** O código que não saiu: por quê, e o "oi" já escrito, quando é a loja que não pode escrever primeiro. */
function NaoSaiu({ codigo }: { codigo: CodigoNaPagina }) {
  return (
    <Faixa tom="aviso" aoVivo>
      <p>{codigo.frase}</p>
      {codigo.oi && (
        <a href={codigo.oi.link} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE, 'mt-2')}>
          Mandar um oi para a loja, {codigo.oi.numero}
        </a>
      )}
    </Faixa>
  );
}

/** Pedir o código do WhatsApp, e dizer se ele saiu. `outra`: o que se diz quando já tinha saído um. */
function usePedirCodigo(endereco: string, recusar: Recusar, primeiro: CodigoNaPagina | null, outra: string) {
  const [pedindo, setPedindo] = useState(false);
  const [codigo, setCodigo] = useState(primeiro);
  /** O que se diz ao pedir, e só então: "Código a caminho". */
  const [frase, setFrase] = useState('');
  const [erro, setErro] = useState('');
  const pedir = async (aoSair: () => void) => {
    if (pedindo) return;
    setPedindo(true);
    setErro('');
    setFrase('');
    try {
      const r = await apiPagina.pedirCodigo(endereco);
      if (r.saiu) setFrase(codigo?.saiu ? outra : 'Código a caminho.');
      setCodigo(r);
      aoSair();
    } catch (e) {
      setErro(recusar(e, 'Não consegui pedir o código agora. Tente de novo.') ?? '');
    } finally {
      setPedindo(false);
    }
  };
  return { pedindo, codigo, frase, erro, pedir };
}

// ─────────────────────────────── o código que abre ───────────────────────────────

export function OCodigo({ endereco, link, fechou, recusar, aoAbrir, aoReler }: {
  endereco: string;
  link: LinkNaPagina | LinkDoPapel;
  /** A página estava aberta e fechou: por quê. */
  fechou: string;
  recusar: Recusar;
  aoAbrir: (a: Aberta | AbertaComPapel) => void;
  aoReler: () => void;
}) {
  const { pedindo, codigo, frase, erro: erroDoPedido, pedir } = usePedirCodigo(endereco, recusar, null, 'Outro código a caminho. O anterior não vale mais.');
  const [digitado, setDigitado] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');
  const campo = useRef<HTMLInputElement>(null);
  const ocupado = pedindo || abrindo;
  const abrir = async () => {
    if (ocupado || digitado.length !== 6) return;
    setAbrindo(true);
    setErro('');
    try {
      aoAbrir(await apiPagina.abrir(endereco, digitado));
    } catch (e) {
      setDigitado('');
      setAbrindo(false);
      // O link parou: a página passa a dizer isso, com o que fazer.
      if (e instanceof ApiError && e.code === 'CODIGO_PARADO') return aoReler();
      setErro(recusar(e, 'Não consegui abrir agora. Tente de novo.') ?? '');
      campo.current?.focus();
    }
  };
  const pediu = !!codigo?.saiu;
  return (
    <Cartao titulo={link.titulo}>
      {fechou && (
        <Faixa tom="aviso" aoVivo>
          {fechou}
        </Faixa>
      )}
      <p className="break-words">{link.texto}</p>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void abrir();
        }}
      >
        <CampoDoCodigo id="pacote-codigo" rotulo="Código de 6 números" valor={digitado} aoMudar={setDigitado} descrito="pacote-codigo-erro pacote-codigo-dica" campo={campo} />
        <Erro id="pacote-codigo-erro">{erro}</Erro>
        {codigo && !codigo.saiu && <NaoSaiu codigo={codigo} />}
        <p role="status" className={cn('break-words font-semibold', !frase && 'sr-only')}>
          {frase}
        </p>
        <Erro id="pacote-pedir-erro">{erroDoPedido}</Erro>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant={pediu || digitado ? 'default' : 'outline'} disabled={ocupado || digitado.length !== 6}>
            {abrindo ? 'Abrindo…' : 'Abrir'}
          </Button>
          <Button type="button" variant={pediu || digitado ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={ocupado} onClick={() => void pedir(() => campo.current?.focus())}>
            {pedindo ? 'Um instante…' : codigo ? 'Mandar outro' : 'Receber o código'}
          </Button>
        </div>
      </form>
      <Dica id="pacote-codigo-dica">Não é você? Feche a página. Depois de 5 códigos errados, o link para e a loja é avisada.</Dica>
    </Cartao>
  );
}

// ─────────────────────────────── o contato novo ───────────────────────────────

export function OContato({ endereco, c, recusar, aoConfirmar, aoParar }: {
  endereco: string;
  c: ConferenciaNaPagina;
  recusar: Recusar;
  aoConfirmar: (frase: string) => void;
  /** Errou cinco vezes: a página não abre mais, e quem manda outra é a loja. */
  aoParar: (frase: string) => void;
}) {
  const { pedindo, codigo, frase, erro: erroDoPedido, pedir } = usePedirCodigo(endereco, recusar, c.codigo, 'O mesmo código foi mandado de novo ao seu WhatsApp.');
  const [doEmail, setDoEmail] = useState('');
  const [doWhatsapp, setDoWhatsapp] = useState('');
  const [mandando, setMandando] = useState(false);
  const [erro, setErro] = useState('');
  const campo = useRef<HTMLInputElement>(null);
  const ocupado = pedindo || mandando;
  const pronto = doEmail.length === 6 && doWhatsapp.length === 6;
  const confirmar = async () => {
    if (ocupado || !pronto) return;
    setMandando(true);
    setErro('');
    try {
      aoConfirmar((await apiPagina.confirmarContato(endereco, { codigoEmail: doEmail, codigoWhatsapp: doWhatsapp })).frase);
    } catch (e) {
      setMandando(false);
      if (e instanceof ApiError && e.code === 'CODIGO_PARADO') return aoParar(e.message);
      setErro(recusar(e, 'Não consegui conferir agora. Tente de novo.') ?? '');
    }
  };
  return (
    <Cartao titulo="Confirme o seu contato">
      <p className="break-words">
        {c.nome}, {c.empresa} escolheu você para receber o pacote da contabilidade. Digite os dois códigos, e este contato passa a valer.
      </p>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void confirmar();
        }}
      >
        <div className="space-y-1">
          <CampoDoCodigo id="pacote-codigo-email" rotulo="O código do e-mail" valor={doEmail} aoMudar={setDoEmail} descrito="pacote-email-dica pacote-contato-erro" />
          <Dica id="pacote-email-dica">Está no e-mail que trouxe este link.</Dica>
        </div>
        <div className="space-y-1">
          <CampoDoCodigo id="pacote-codigo-whatsapp" rotulo="O código do WhatsApp" valor={doWhatsapp} aoMudar={setDoWhatsapp} descrito="pacote-whatsapp-dica pacote-contato-erro" campo={campo} />
          <Dica id="pacote-whatsapp-dica">Foi para o número de final {c.finalDoWhatsapp}.</Dica>
        </div>
        <Erro id="pacote-contato-erro">{erro}</Erro>
        {codigo && !codigo.saiu && <NaoSaiu codigo={codigo} />}
        <p role="status" className={cn('break-words font-semibold', !frase && 'sr-only')}>
          {frase}
        </p>
        <Erro id="pacote-pedir-erro">{erroDoPedido}</Erro>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={ocupado || !pronto}>
            {mandando ? 'Conferindo…' : 'Confirmar'}
          </Button>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => void pedir(() => campo.current?.focus())}>
            {pedindo ? 'Um instante…' : 'Mandar de novo ao WhatsApp'}
          </Button>
        </div>
      </form>
      <Dica>
        Esta página vale até {quandoFoi(c.valeAte, hojeNaLoja())}.{c.restam < 5 ? ` ${c.restam === 1 ? 'Resta 1 tentativa' : `Restam ${c.restam} tentativas`}.` : ''} Se você não cuida da contabilidade desta empresa, feche a página: sem os dois códigos, nada é mandado a você.
      </Dica>
    </Cartao>
  );
}

// ─────────────────────────────── o link que não abre mais ───────────────────────────────

export function OLinkFechado({ endereco, link, recusar }: { endereco: string; link: LinkNaPagina | LinkDoPapel; recusar: Recusar }) {
  const [pedindo, setPedindo] = useState(false);
  const [frase, setFrase] = useState('');
  const [erro, setErro] = useState('');
  const pedir = async () => {
    if (pedindo) return;
    setPedindo(true);
    setErro('');
    try {
      setFrase((await apiPagina.pedirOutro(endereco)).frase);
    } catch (e) {
      setErro(recusar(e, 'Não consegui avisar a loja agora. Tente de novo.') ?? '');
    } finally {
      setPedindo(false);
    }
  };
  return (
    <Cartao titulo={link.titulo}>
      <p className="break-words">{link.texto}</p>
      {frase && (
        <Faixa tom="ok" aoVivo>
          {frase}
        </Faixa>
      )}
      <Erro id="pacote-outro-erro">{erro}</Erro>
      {link.outro.pode && !link.outro.feito && !frase && (
        <Button type="button" disabled={pedindo} onClick={() => void pedir()}>
          {pedindo ? 'Um instante…' : 'Pedir outro link'}
        </Button>
      )}
    </Cartao>
  );
}

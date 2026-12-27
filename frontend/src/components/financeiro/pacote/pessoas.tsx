'use client';

import { useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  camposDaPessoa,
  corpoDaMudanca,
  corpoDaPessoaNova,
  CUIDAS,
  formularioCompleto,
  LIMITES,
  oQueMudou,
  pedeOPin,
  problemaDoCampo,
  quandoFoi,
  type CampoDaPessoa,
  type Cuida,
  type FormularioDaPessoa,
  type PessoaNaTela,
  type RespostaDaPessoa,
  type SituacaoDoContato,
  type Sugestao,
} from '@/lib/pacote-contador';
import { Quadro } from '@/components/conciliacao/quadro';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2, type Tom } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '../contas/pecas';
import { BlocoDoPin } from '../contas/pin';
import { useChave, useEnvio, usePinDoPacote } from './envio';

// QUEM RECEBE O PACOTE (PC-3 e PC-4): entrar na lista, mudar e sair. Para onde o pacote vai só muda com o PIN, e o contato só vale depois que a pessoa do escritório digita os
// dois códigos, o do e-mail e o do WhatsApp, numa página. O contato de antes recebe um aviso.

export const DO_CONTATO: Record<SituacaoDoContato, { tom: Tom; texto: string }> = {
  conferido: { tom: 'ok', texto: 'Contato conferido' },
  esperando: { tom: 'aviso', texto: 'Falta digitar os dois códigos' },
  venceu: { tom: 'aviso', texto: 'Os códigos venceram' },
  parou: { tom: 'critico', texto: 'Os códigos foram errados 5 vezes' },
};

const ROTULO: Record<CampoDaPessoa, string> = { nome: 'Nome', email: 'E-mail do escritório', whatsapp: 'WhatsApp, para o código' };

/** Os campos que a pessoa preenche. O problema de um campo só aparece depois de ela sair dele. */
function Campos({ id, f, aoMudar, campos, dicaDoWhatsapp, emBranco = false }: {
  id: string;
  f: FormularioDaPessoa;
  aoMudar: (v: Partial<FormularioDaPessoa>) => void;
  campos: readonly CampoDaPessoa[];
  dicaDoWhatsapp: string;
  /** Mudando a pessoa: o WhatsApp em branco é o de hoje. */
  emBranco?: boolean;
}) {
  const [saiu, setSaiu] = useState<readonly CampoDaPessoa[]>([]);
  const problema = (c: CampoDaPessoa): string | null => (saiu.includes(c) && !(emBranco && c === 'whatsapp' && !f[c].trim()) ? problemaDoCampo(c, f[c]) : null);
  return (
    <div className="space-y-3">
      {campos.map((c) => {
        const erro = problema(c);
        const dica = c === 'whatsapp' ? dicaDoWhatsapp : '';
        return (
          <div key={c} className="space-y-1">
            <Label htmlFor={`${id}-${c}`}>{ROTULO[c]}</Label>
            <Input
              id={`${id}-${c}`}
              value={f[c]}
              type={c === 'email' ? 'email' : 'text'}
              inputMode={c === 'email' ? 'email' : c === 'whatsapp' ? 'tel' : undefined}
              maxLength={LIMITES[c]}
              autoComplete="off"
              aria-invalid={erro ? true : undefined}
              aria-describedby={erro || dica ? `${id}-${c}-nota` : undefined}
              onChange={(e) => aoMudar({ [c]: e.target.value })}
              onBlur={() => setSaiu((a) => (a.includes(c) ? a : [...a, c]))}
            />
            {(erro || dica) && (
              <p id={`${id}-${c}-nota`} className={`break-words text-xs ${erro ? 'font-semibold text-destructive' : texto2}`}>
                {erro ?? dica}
              </p>
            )}
          </div>
        );
      })}
      <div className="space-y-1">
        <Label htmlFor={`${id}-cuida`}>Cuida de</Label>
        <Select id={`${id}-cuida`} value={f.cuida} onChange={(e) => aoMudar({ cuida: e.target.value as Cuida })}>
          {CUIDAS.map((c) => (
            <option key={c.v} value={c.v}>
              {c.rotulo}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

// ─────────────────────────────── alguém entra na lista ───────────────────────────────

/** "Conferir este contato?", com o resumo e o PIN. */
function Conferir({ f, sugestao, aoFechar, aoFeito, aoSugestao }: {
  f: FormularioDaPessoa;
  sugestao: Sugestao | null;
  aoFechar: () => void;
  aoFeito: () => void;
  /** O contador do cadastro mudou enquanto a tela estava aberta. */
  aoSugestao: (s: Sugestao) => void;
}) {
  const p = usePinDoPacote(true);
  const e = useEnvio<RespostaDaPessoa>({
    p,
    aoFeito,
    aoReler: aoFeito,
    aoMudou: (agora) => {
      const s = agora as Sugestao | undefined;
      if (!s?.marca) return false;
      aoSugestao(s);
      return true;
    },
  });
  const chave = useChave();
  const pronto = formularioCompleto(f, camposDaPessoa(sugestao)) && p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void e.mandar(() => apiPacote.novaPessoa(corpoDaPessoaNova(f, sugestao, chave, p.pin)));
  };
  return (
    <Quadro titulo="Conferir este contato?" botao="Mandar os códigos" pronto={pronto} envio={e} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <p>O Regem manda um código ao WhatsApp e outro ao e-mail. A pessoa digita os dois na página, e o contato passa a valer.</p>
      <Pares>
        <Par rotulo="Nome">{sugestao?.nome ?? f.nome.trim()}</Par>
        <Par rotulo="E-mail">{(sugestao?.email ?? f.email.trim()) || 'Falta preencher'}</Par>
        <Par rotulo="WhatsApp">{sugestao?.finalDoWhatsapp ? `Final ${sugestao.finalDoWhatsapp}, o do cadastro` : f.whatsapp.trim() || 'Falta preencher'}</Par>
        <Par rotulo="Cuida de">{CUIDAS.find((c) => c.v === f.cuida)?.rotulo}</Par>
      </Pares>
      <BlocoDoPin p={p} id="pacote-pin" oQue="Escolher quem recebe" aoConfirmar={enviar} />
    </Quadro>
  );
}

const EM_BRANCO: FormularioDaPessoa = { nome: '', cuida: 'fiscal', email: '', whatsapp: '' };

/** O formulário de quem entra na lista. `pe`: onde o botão fica (no cartão da primeira vez, ou no pé da gaveta). */
function useQuemEntra(doCadastro: Sugestao | null, aoFeito: () => void) {
  const [sugestao, setSugestao] = useState(doCadastro);
  // Quem já é o contador da loja costuma cuidar de tudo.
  const [f, setF] = useState<FormularioDaPessoa>(doCadastro ? { ...EM_BRANCO, cuida: 'tudo' } : EM_BRANCO);
  const [conferindo, setConferindo] = useState(false);
  const campos = camposDaPessoa(sugestao);
  const oQueTem = [sugestao?.email && `E-mail ${sugestao.email}`, sugestao?.finalDoWhatsapp && `WhatsApp de final ${sugestao.finalDoWhatsapp}`].filter(Boolean);
  const botao = (
    <Button type="button" className={BOTAO_DO_PE} disabled={!formularioCompleto(f, campos)} onClick={() => setConferindo(true)}>
      Conferir com o PIN
    </Button>
  );
  const formulario = (
    <div className="space-y-3 text-sm">
      {sugestao && (
        <Faixa tom="info" titulo={`${sugestao.nome} já é o contador no cadastro`}>
          <p>
            {oQueTem.length > 0 && `${oQueTem.join(', ')}. `}
            {sugestao.falta.length > 0 && 'Falta só o que está embaixo.'}
          </p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setSugestao(null)}>
            Escolher outra pessoa
          </Button>
        </Faixa>
      )}
      <Campos id="pacote-pessoa" f={f} aoMudar={(v) => setF((a) => ({ ...a, ...v }))} campos={campos} dicaDoWhatsapp="Com DDD" />
    </div>
  );
  const dialogo = conferindo && (
    <Conferir
      f={f}
      sugestao={sugestao}
      aoFechar={() => setConferindo(false)}
      aoFeito={() => {
        setConferindo(false);
        aoFeito();
      }}
      aoSugestao={setSugestao}
    />
  );
  return { formulario, botao, dialogo };
}

/** A primeira vez: sem ninguém na lista, o mês é isto. */
export function PrimeiraVez({ sugestao, aoFeito }: { sugestao: Sugestao | null; aoFeito: () => void }) {
  const { formulario, botao, dialogo } = useQuemEntra(sugestao, aoFeito);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Card className="min-w-0 p-4">
        <section aria-labelledby="pacote-quem" className="space-y-3">
          <h2 id="pacote-quem" className="font-display text-base font-bold">
            Quem recebe
          </h2>
          {formulario}
          <div className="flex flex-wrap justify-end">{botao}</div>
        </section>
      </Card>
      <Card className="min-w-0 p-4">
        <section aria-labelledby="pacote-antes" className="space-y-3">
          <h2 id="pacote-antes" className="font-display text-base font-bold">
            Antes do primeiro envio
          </h2>
          <ul className="list-disc space-y-2 pl-5 text-sm">
            <li>O Regem manda um código para este WhatsApp, e outro para este e-mail.</li>
            <li>A pessoa do escritório digita os dois numa página. Só então o contato passa a valer.</li>
            <li>Se a loja já tem um contador no ponto, ele aparece aqui para você aproveitar.</li>
          </ul>
        </section>
      </Card>
      {dialogo}
    </div>
  );
}

export function GavetaDoContatoNovo({ sugestao, aoFechar, aoFeito }: { sugestao: Sugestao | null; aoFechar: () => void; aoFeito: () => void }) {
  const { formulario, botao, dialogo } = useQuemEntra(sugestao, aoFeito);
  return (
    <>
      <Gaveta
        titulo="Um contato novo"
        aoFechar={aoFechar}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Voltar
            </Button>
            {botao}
          </>
        }
      >
        {formulario}
      </Gaveta>
      {dialogo}
    </>
  );
}

// ─────────────────────────────── mudar quem já está na lista ───────────────────────────────

const POR_ONDE = { email: 'O e-mail', whatsapp: 'O WhatsApp' } as const;
const CODIGO: Record<PessoaNaTela['codigos'][number]['situacao'], string> = {
  na_fila: 'está na fila',
  mandando: 'está saindo',
  mandado: 'foi mandado',
  nao_se_sabe: 'pode não ter chegado',
  desistiu: 'não saiu',
};

function OContato({ pessoa, ocupado, aoMandarCodigos }: { pessoa: PessoaNaTela; ocupado: boolean; aoMandarCodigos: () => void }) {
  const hoje = hojeNaLoja();
  const { tom, texto } = DO_CONTATO[pessoa.situacao];
  if (pessoa.situacao === 'conferido')
    return (
      <Faixa tom={tom} titulo={texto}>
        {pessoa.conferidoEm && `Em ${quandoFoi(pessoa.conferidoEm, hoje)}.`}
      </Faixa>
    );
  return (
    <Faixa tom={tom} titulo={texto}>
      {pessoa.esperaAte && <p>A página do contato vale até {quandoFoi(pessoa.esperaAte, hoje)}. Antes disso, nada vai para esta pessoa.</p>}
      {pessoa.codigos.map((c) => (
        <p key={c.canal}>
          {POR_ONDE[c.canal]} {CODIGO[c.situacao]}.{c.frase ? ` ${c.frase}` : ''}
        </p>
      ))}
      <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} disabled={ocupado} onClick={aoMandarCodigos}>
        Mandar os códigos de novo
      </Button>
    </Faixa>
  );
}

function TirarDaLista({ pessoa, aoFechar, aoFeito }: { pessoa: PessoaNaTela; aoFechar: () => void; aoFeito: () => void }) {
  const e = useEnvio<{ frase: string }>({ aoFeito, aoReler: aoFeito });
  return (
    <Dialogo
      alerta
      titulo={`Tirar ${pessoa.nome} da lista?`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial disabled={e.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button
            type="button"
            variant="destructive"
            className={BOTAO_DO_PE}
            disabled={e.enviando}
            onClick={() => void e.mandar(() => apiPacote.tirarPessoa(pessoa.id, pessoa.versao).then(() => ({ frase: 'Fora da lista. Os próximos pacotes não vão mais para esta pessoa.' })))}
          >
            {e.enviando ? 'Um instante…' : 'Tirar da lista'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>Os próximos pacotes não vão mais para esta pessoa, e os links que estão com ela param de abrir. Se o contato já valia, ele recebe um aviso.</p>
        {e.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {e.erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function GavetaDaPessoa({ pessoa, aoFechar, aoFeito, aoTrocar }: {
  pessoa: PessoaNaTela;
  aoFechar: () => void;
  /** Fecha e lê os ajustes de novo. */
  aoFeito: () => void;
  /** Alguém mudou esta pessoa enquanto a gaveta estava aberta. */
  aoTrocar: (p: PessoaNaTela) => void;
}) {
  const p = usePinDoPacote(false);
  const [f, setF] = useState<FormularioDaPessoa>({ nome: pessoa.nome, cuida: pessoa.cuida, email: pessoa.email, whatsapp: '' });
  const [saindo, setSaindo] = useState(false);
  const aoMudou = (agora: unknown): boolean => {
    const nova = agora as PessoaNaTela | undefined;
    if (nova?.id !== pessoa.id) return false;
    aoTrocar(nova);
    return true;
  };
  const e = useEnvio<RespostaDaPessoa>({ p, aoFeito, aoMudou, aoReler: aoFeito });
  const codigos = useEnvio<RespostaDaPessoa>({ aoFeito: (r) => aoTrocar(r.pessoa), aoMudou, aoReler: aoFeito });
  const mudou = oQueMudou(pessoa, f);
  const comPin = pedeOPin(mudou);
  const contato = 'email' in mudou || 'whatsapp' in mudou;
  const certo = formularioCompleto(f, f.whatsapp.trim() ? ['nome', 'email', 'whatsapp'] : ['nome', 'email']);
  const pronto = certo && Object.keys(mudou).length > 0 && (!comPin || (p.completo && !p.travado));
  const enviar = () => {
    if (pronto) void e.mandar(() => apiPacote.mudarPessoa(pessoa.id, corpoDaMudanca(pessoa, f, p.pin)));
  };
  if (p.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <>
      <Gaveta
        titulo={pessoa.nome}
        aoFechar={aoFechar}
        rodape={
          <>
            <Button type="button" variant="outline" className={`mr-auto ${BOTAO_DO_PE}`} disabled={e.enviando} onClick={() => setSaindo(true)}>
              Tirar da lista
            </Button>
            <Button type="button" variant="outline" disabled={e.enviando} onClick={aoFechar}>
              Voltar
            </Button>
            {comPin && p.semPin ? (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
                Criar o PIN de aprovação
              </Button>
            ) : (
              <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || e.enviando} onClick={enviar}>
                {e.enviando ? 'Um instante…' : comPin ? 'Mudar com o PIN' : 'Salvar'}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4 text-sm">
          <p className={`break-words ${texto2}`}>Este contato recebe: {pessoa.recebe.toLowerCase()}.</p>
          <OContato pessoa={pessoa} ocupado={codigos.enviando} aoMandarCodigos={() => void codigos.mandar(() => apiPacote.mandarCodigos(pessoa.id, pessoa.versao))} />
          {codigos.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {codigos.erro}
            </p>
          )}
          <Campos id="pacote-mudar" f={f} aoMudar={(v) => setF((a) => ({ ...a, ...v }))} campos={['nome', 'email', 'whatsapp']} dicaDoWhatsapp={`Hoje, final ${pessoa.finalDoWhatsapp}. Em branco, continua o mesmo.`} emBranco />
          {contato && (
            <Faixa tom="aviso" titulo="Pediram a troca por mensagem?">
              Ligue antes para o número que você já tem. O contato novo só vale depois dos dois códigos, e o de antes recebe um aviso.
            </Faixa>
          )}
          {comPin && <p className="break-words">Os links que estão com esta pessoa param de abrir. Se um pacote já foi, mande outro link na tela do mês.</p>}
          {comPin && <BlocoDoPin p={p} id="pacote-pin" oQue="Mudar quem recebe" aoConfirmar={enviar} />}
          {e.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {e.erro}
            </p>
          )}
        </div>
      </Gaveta>
      {saindo && <TirarDaLista pessoa={pessoa} aoFechar={() => setSaindo(false)} aoFeito={aoFeito} />}
    </>
  );
}

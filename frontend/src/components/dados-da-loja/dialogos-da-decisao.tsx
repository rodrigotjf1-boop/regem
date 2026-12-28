'use client';

import { useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { apiDados } from '@/lib/api-dados-da-loja';
import {
  AVISOU_POR, corpoDoAviso, respostasQueMudaram, type AvisouPor, type CasoDoPresidente, type ContatoDoAdvogado, type FormDoAviso, type PerguntaId, type PerguntaNaTela, type Resposta,
} from '@/lib/casos-da-loja';
import { confirmouEscrevendo, soNumeros } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { abrirOWhatsapp } from '@/components/financeiro/agenda/abrir-whatsapp';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { CampoDoArquivo, useArquivo } from './arquivo-para-guardar';
import { DialogoDoContato } from './contato-do-advogado';
import { Campo, CampoDoDia, copiar, diaCabe, Escolhas, EscrevaParaConfirmar, ligado, ParesDe, Quadro, SemPartir, useEnvio, type Alvo, type DoDialogo } from './pecas';

// O QUE SÓ O PRESIDENTE E O C&O FAZEM num caso de vazamento (CD-12 e CD-13): mandar ao advogado, ler os rascunhos, marcar que avisou, decidir não avisar,
// responder às perguntas da lei e avisar a DMS. O Regem nunca diz que precisa avisar nem que não precisa, e não manda nada às pessoas nem à ANPD.

type DaDecisao = DoDialogo & { alvo: Alvo; caso: CasoDoPresidente };

// ── mandar ao advogado ───────────────────────────────────────────────────────

/** Sem o contato, ele se cadastra ali mesmo, e o texto abre em seguida. */
export function DialogoAoAdvogado({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const [guardado, setGuardado] = useState<ContatoDoAdvogado | null>(null);
  const contato = guardado ? { nome: guardado.escritorio, email: !!guardado.email, whatsapp: !!guardado.whatsapp } : caso.advogado;
  if (!contato)
    return (
      <DialogoDoContato
        antes="Escreva antes para quem o caso vai."
        aoFechar={aoFechar}
        aoSalvar={(c) => {
          setGuardado(c);
          aoMudar();
        }}
      />
    );
  return <OTextoAoAdvogado alvo={alvo} caso={caso} contato={contato} aoFechar={aoFechar} aoMudar={aoMudar} />;
}

type PorOnde = 'email' | 'whatsapp';

function OTextoAoAdvogado({ alvo, caso, contato, aoFechar, aoMudar }: DaDecisao & { contato: NonNullable<CasoDoPresidente['advogado']> }) {
  const p = usePin(apiDados.pin);
  const porEmail = useEnvio({ aoFechar, aoMudar }, p);
  const naConversa = useEnvio({ aoFechar, aoMudar });
  const [porOnde, setPorOnde] = useState<PorOnde>(contato.email ? 'email' : 'whatsapp');
  // Enquanto ninguém mexe, vale o texto do servidor, que se refaz quando o caso muda.
  const [mexido, setMexido] = useState<string | null>(null);
  const texto = mexido ?? caso.aoAdvogado;
  const [escrito, setEscrito] = useState('');
  const curto = texto.trim().length < 10 ? 'Escreva o texto.' : undefined;
  const oEmail = porOnde === 'email';
  const envio = oEmail ? porEmail : naConversa;
  const pronto = !curto && (!oEmail || (confirmouEscrevendo('enviar', alvo.numero, escrito) && p.completo && !p.travado));

  const mandar = () =>
    void porEmail.mandar(
      () => apiDados.mandarPorEmail(alvo.id, { versao: alvo.versao, texto: texto.trim(), escrito, pin: p.pin }),
      (r) => {
        aoMudar();
        if (r.situacao === 'nao_saiu') return porEmail.setErro('O e-mail não saiu, e nada chegou ao advogado. Tente de novo, ou ligue para ele.');
        if (r.situacao === 'nao_sei') toast.error('Não sei se o e-mail saiu. Confira com ele antes de mandar de novo.', 9000);
        else toast.success('Mandado. O prazo continua contando.');
        aoFechar();
      },
    );
  const abrir = () =>
    void naConversa.mandar(
      () => abrirOWhatsapp(async () => {
        const r = await apiDados.abrirNoWhatsapp(alvo.id, alvo.versao, texto.trim());
        return { ...r, link: r.link ?? null };
      }),
      (r) => {
        aoMudar();
        if (r.semRascunhos) toast.info('A conversa abriu com o texto. Os rascunhos não couberam: copie em "Ver os rascunhos" e cole lá.', 9000);
        else toast.success('A conversa abriu com o texto escrito. Falta você mandar.', 7000);
        aoFechar();
      },
    );
  const agir = () => {
    if (pronto) (oEmail ? mandar : abrir)();
  };
  const id = 'caso-advogado';
  return (
    <Quadro
      titulo="Mandar ao advogado"
      botao={oEmail ? 'Mandar' : 'Abrir o WhatsApp'}
      larga
      pronto={pronto}
      envio={envio}
      p={oEmail ? p : undefined}
      aoFechar={aoFechar}
      aoEnviar={agir}
    >
      <Campo
        id={id}
        rotulo="O texto"
        dica={`Vai para ${contato.nome ?? 'o contato cadastrado'}, com os rascunhos embaixo. O texto do Regem não leva nome de cliente. O que você escrever vai junto.`}
        erro={curto}
      >
        <textarea id={id} className={AREA_DE_TEXTO} rows={14} maxLength={3000} value={texto} onChange={(e) => setMexido(e.target.value)} {...ligado(id, { dica: true, erro: curto })} />
      </Campo>
      {contato.email && contato.whatsapp && (
        <Escolhas
          legenda="Por onde"
          opcoes={[
            { v: 'email', rotulo: 'Por e-mail', dica: 'O Regem manda agora' },
            { v: 'whatsapp', rotulo: 'Pelo seu WhatsApp', dica: 'Abre a conversa com o texto escrito, e quem manda é você' },
          ]}
          valor={porOnde}
          aoMudar={setPorOnde}
        />
      )}
      {!contato.whatsapp && <p className={`text-xs ${texto2}`}>Vai por e-mail.</p>}
      {!contato.email && <p className={`text-xs ${texto2}`}>Abre a conversa no seu WhatsApp, com o texto escrito. Quem manda é você.</p>}
      {oEmail && (
        <>
          <EscrevaParaConfirmar id={`${id}-enviar`} verbo="enviar" para="mandar" numero={alvo.numero} valor={escrito} aoMudar={setEscrito} aoEnviar={agir} />
          <BlocoDoPin p={p} id={`${id}-pin`} oQue="Mandar ao advogado" aoConfirmar={agir} />
        </>
      )}
    </Quadro>
  );
}

// ── os rascunhos ─────────────────────────────────────────────────────────────

/** Um para cada público, e o da ANPD por último: são dois ou mais. */
export function DialogoDosRascunhos({ caso, aoFechar }: { caso: CasoDoPresidente; aoFechar: () => void }) {
  // O que a pessoa está lendo não muda debaixo dela.
  const [rascunhos] = useState(caso.rascunhos);
  const todos = rascunhos.map((r) => `${r.para}\n\n${r.texto}`).join('\n\n\n');
  const dois = rascunhos.length === 2;
  return (
    <Dialogo
      titulo={dois ? 'Os dois rascunhos' : 'Os rascunhos'}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" variant="outline" onClick={() => baixarAnexo(new Blob([todos], { type: 'text/plain;charset=utf-8' }), `rascunhos-caso-${caso.numero}.txt`)}>
            Baixar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} onClick={() => void copiar(todos, 'Textos copiados.')}>
            {dois ? 'Copiar os dois' : 'Copiar todos'}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <p>
          O Regem não manda a ninguém: quem manda é você, depois de ler com o advogado.{todos.includes('[') && ' O que está entre colchetes o Regem não sabe: complete antes.'}
        </p>
        {rascunhos.map((r) => (
          <div key={r.id} className="min-w-0 space-y-2">
            <Campo id={`caso-rascunho-${r.id}`} rotulo={r.para} dica={r.id === 'anpd' ? 'Este se preenche no site da ANPD, com a conta gov.br de quem responde pela empresa.' : undefined}>
              <textarea
                id={`caso-rascunho-${r.id}`}
                className={AREA_DE_TEXTO}
                rows={11}
                readOnly
                value={r.texto}
                {...ligado(`caso-rascunho-${r.id}`, { dica: r.id === 'anpd' })}
              />
            </Campo>
            <Button type="button" size="sm" variant="outline" aria-label={`Copiar este: ${r.para}`} onClick={() => void copiar(r.texto, 'Texto copiado.')}>
              Copiar este
            </Button>
          </div>
        ))}
      </div>
    </Dialogo>
  );
}

// ── já avisei, não vou avisar ────────────────────────────────────────────────

export function DialogoJaAvisei({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const { hoje } = caso.dias;
  const [falta] = useState({ pessoas: !caso.marcos.pessoas, anpd: !caso.marcos.anpd });
  // Com as duas por marcar, a pessoa escolhe: o que se guarda aqui não se apaga.
  const [f, setF] = useState<FormDoAviso>({ pessoas: falta.pessoas && !falta.anpd, anpd: falta.anpd && !falta.pessoas, dia: hoje, numero: '', receberam: '', porOnde: '' });
  const mudar = (campos: Partial<FormDoAviso>) => setF((a) => ({ ...a, ...campos }));
  const prova = useArquivo({ comPdf: true });
  const tamanho = f.numero.trim().length;
  const curto = f.anpd && tamanho > 0 && tamanho < 3 ? 'O número tem 3 letras ou mais. Se não tem em mãos, deixe em branco.' : undefined;
  const erroDoDia = f.dia && !diaCabe(f.dia, caso.marcos.soube, hoje) ? 'De quando a loja soube até hoje.' : undefined;
  const pronto = (f.pessoas || f.anpd) && !!f.dia && !erroDoDia && !curto && prova.pronto;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.jaAvisei(alvo.id, corpoDoAviso(alvo.versao, f), prova.arquivo),
      () => {
        const [pessoas, anpd] = [f.pessoas || !falta.pessoas, f.anpd || !falta.anpd];
        toast.success(pessoas && anpd ? 'Guardado. Agora conto o prazo para completar.' : `Guardado. Falta marcar ${pessoas ? 'a ANPD' : 'as pessoas'}.`);
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'caso-avisei';
  return (
    <Quadro titulo="Já avisei" botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>O Regem não avisa ninguém: aqui você marca o que já fez. Se os dias foram diferentes, marque um de cada vez.</p>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 text-sm font-semibold">Quem você avisou</legend>
        {falta.pessoas && (
          <Marca id={`${id}-pessoas`} marcada={f.pessoas} aoMudar={(pessoas) => mudar({ pessoas })}>
            As pessoas
          </Marca>
        )}
        {falta.anpd && (
          <Marca id={`${id}-anpd`} marcada={f.anpd} aoMudar={(anpd) => mudar({ anpd })}>
            A ANPD
          </Marca>
        )}
      </fieldset>
      <CampoDoDia id={`${id}-dia`} rotulo="Avisado em" valor={f.dia} aoMudar={(dia) => mudar({ dia })} de={caso.marcos.soube} ate={hoje} erro={erroDoDia} />
      {f.pessoas && (
        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
          <Campo id={`${id}-receberam`} rotulo="Quantas receberam, se souber">
            <Input id={`${id}-receberam`} className="max-w-32" inputMode="numeric" autoComplete="off" value={f.receberam} onChange={(e) => mudar({ receberam: soNumeros(e.target.value, 7) })} />
          </Campo>
          <Campo id={`${id}-por-onde`} rotulo="Por onde">
            <Select id={`${id}-por-onde`} value={f.porOnde} onChange={(e) => mudar({ porOnde: e.target.value as AvisouPor | '' })}>
              <option value="">Prefiro não dizer agora</option>
              {AVISOU_POR.map((a) => (
                <option key={a.v} value={a.v}>
                  {a.rotulo}
                </option>
              ))}
            </Select>
          </Campo>
        </div>
      )}
      {f.anpd && (
        <Campo id={`${id}-numero`} rotulo="Número que a ANPD deu" dica="Se ainda não tem, deixe em branco." erro={curto}>
          <Input id={`${id}-numero`} className="max-w-64" value={f.numero} maxLength={40} autoComplete="off" onChange={(e) => mudar({ numero: e.target.value })} {...ligado(`${id}-numero`, { dica: true, erro: curto })} />
        </Campo>
      )}
      <CampoDoArquivo id={`${id}-prova`} rotulo="A prova, se tiver" dica="A foto do aviso ou o recibo da ANPD, em foto ou PDF. Até 5 MB." a={prova} />
    </Quadro>
  );
}

export function DialogoNaoAvisar({ alvo, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo }) {
  const p = usePin(apiDados.pin);
  const envio = useEnvio({ aoFechar, aoMudar }, p);
  const [motivo, setMotivo] = useState('');
  const [quem, setQuem] = useState('');
  const escrito = motivo.trim().length;
  const curto = escrito > 0 && escrito < 10 ? 'Escreva um pouco mais.' : undefined;
  const nomeCurto = quem.trim().length === 1 ? 'Escreva o nome.' : undefined;
  const pronto = escrito >= 10 && !nomeCurto && p.completo && !p.travado;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.naoAvisar(alvo.id, { versao: alvo.versao, motivo: motivo.trim(), quemAjudou: quem.trim() || undefined, pin: p.pin }),
      () => {
        toast.success('Guardado por 5 anos.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'caso-nao-avisar';
  return (
    <Quadro titulo="Não vou avisar" botao="Guardar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={guardar}>
      <Campo id={id} rotulo="Por quê" dica="Fica guardado por 5 anos. Se perguntarem, a loja mostra que pensou no assunto." erro={curto}>
        <textarea id={id} className={AREA_DE_TEXTO} rows={4} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} {...ligado(id, { dica: true, erro: curto })} />
      </Campo>
      <Campo id={`${id}-quem`} rotulo="Quem ajudou a decidir, se alguém ajudou" erro={nomeCurto}>
        <Input id={`${id}-quem`} value={quem} maxLength={80} autoComplete="off" onChange={(e) => setQuem(e.target.value)} {...ligado(`${id}-quem`, { erro: nomeCurto })} />
      </Campo>
      <p className={`text-xs ${texto2}`}>Se mudar de ideia, dá para avisar depois: o motivo de agora continua no registro.</p>
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Decidir não avisar" aoConfirmar={guardar} />
    </Quadro>
  );
}

// ── as perguntas da lei ──────────────────────────────────────────────────────

const RESPOSTAS: readonly { v: Resposta | null; id: string; rotulo: string }[] = [
  { v: 'sim', id: 'sim', rotulo: 'Sim' },
  { v: 'nao', id: 'nao', rotulo: 'Não' },
  { v: null, id: 'falta', rotulo: 'Não sei ainda' },
];

function UmaPergunta({ pergunta, valor, aoMudar }: { pergunta: PerguntaNaTela; valor: Resposta | null; aoMudar: (r: Resposta | null) => void }) {
  const nome = `caso-pergunta-${pergunta.id}`;
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={`${nome}-fato`}>
      <legend className="text-sm font-semibold">{pergunta.titulo}</legend>
      <p id={`${nome}-fato`} className={`break-words text-xs ${texto2}`}>
        <SemPartir texto={pergunta.texto} />
      </p>
      <div className="flex flex-wrap gap-2">
        {RESPOSTAS.map((r) => (
          <label
            key={r.id}
            htmlFor={`${nome}-${r.id}`}
            className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold', valor === r.v ? 'border-primary bg-primary/10' : 'border-input bg-card')}
          >
            <input
              id={`${nome}-${r.id}`}
              type="radio"
              name={nome}
              checked={valor === r.v}
              onChange={() => aoMudar(r.v)}
              className="h-4 w-4 flex-none accent-[hsl(var(--primary))]"
            />
            <span className="whitespace-nowrap">{r.rotulo}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DialogoDasPerguntas({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [perguntas] = useState(caso.perguntas);
  const [agora, setAgora] = useState<Partial<Record<PerguntaId, Resposta | null>>>({});
  const mudaram = respostasQueMudaram(perguntas, agora);
  const pronto = Object.keys(mudaram).length > 0;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.responderPerguntas(alvo.id, alvo.versao, mudaram),
      () => {
        toast.success('Guardado, com quem respondeu e quando.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Responder as perguntas" botao="Guardar" larga pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>{caso.dicaDasPerguntas} Embaixo de cada pergunta está o que o Regem sabe.</p>
      {perguntas.map((p) => {
        const mexida = agora[p.id];
        return <UmaPergunta key={p.id} pergunta={p} valor={mexida === undefined ? p.resposta : mexida} aoMudar={(r) => setAgora((a) => ({ ...a, [p.id]: r }))} />;
      })}
    </Quadro>
  );
}

// ── depois do aviso ──────────────────────────────────────────────────────────

export function DialogoJaDisse({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const { hoje } = caso.dias;
  const desde = caso.marcos.pessoas ?? caso.marcos.soube;
  const [dia, setDia] = useState(hoje);
  const comprovante = useArquivo({ comPdf: true });
  const erro = dia && !diaCabe(dia, desde, hoje) ? 'Do dia do aviso às pessoas até hoje.' : undefined;
  const pronto = !!dia && !erro && comprovante.pronto;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.jaDeclarei(alvo.id, alvo.versao, dia, comprovante.arquivo),
      () => {
        toast.success('Guardado, com o dia.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Já disse à ANPD" botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>A ANPD pede uma declaração de que as pessoas receberam o aviso.</p>
      <CampoDoDia id="caso-declarei-dia" rotulo="Entregue em" valor={dia} aoMudar={setDia} de={desde} ate={hoje} erro={erro} />
      <CampoDoArquivo id="caso-declarei-foto" rotulo="Comprovante, se tiver" dica="Foto ou PDF. Até 5 MB." a={comprovante} />
    </Quadro>
  );
}

export function DialogoJaCompletei({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const { hoje } = caso.dias;
  const desde = caso.marcos.anpd ?? caso.marcos.soube;
  const [dia, setDia] = useState(hoje);
  const erro = dia && !diaCabe(dia, desde, hoje) ? 'Do dia do aviso à ANPD até hoje.' : undefined;
  const pronto = !!dia && !erro;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.jaCompletei(alvo.id, alvo.versao, dia),
      () => {
        toast.success('Guardado, com o dia.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Já completei" botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>O que tinha ficado sem resposta no aviso à ANPD foi completado no site dela.</p>
      <CampoDoDia id="caso-completei-dia" rotulo="Completado em" valor={dia} aoMudar={setDia} de={desde} ate={hoje} erro={erro} />
    </Quadro>
  );
}

// ── avisar a DMS ─────────────────────────────────────────────────────────────

export function DialogoDaDms({ alvo, caso, aoFechar, aoMudar }: DaDecisao) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const avisar = () =>
    void envio.mandar(
      () => apiDados.avisarADms(alvo.id, alvo.versao),
      (r) => {
        aoMudar();
        if (r.situacao === 'nao_saiu') return envio.setErro('O aviso não saiu. Tente de novo daqui a pouco.');
        if (r.situacao === 'nao_sei') toast.error('Não sei se o aviso saiu. Pode avisar de novo: a DMS junta pelo número do caso.', 9000);
        else toast.success('Avisado. Se a DMS precisar de mais, fala com você.', 7000);
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Avisar a DMS" botao="Avisar" pronto envio={envio} aoFechar={aoFechar} aoEnviar={avisar}>
      <p>Vai só isto, com o número do caso:</p>
      <ParesDe linhas={caso.aDms} />
      <p className={`text-xs ${texto2}`}>Nenhum nome de cliente vai. A DMS avisa o iFood, se for preciso.</p>
    </Quadro>
  );
}

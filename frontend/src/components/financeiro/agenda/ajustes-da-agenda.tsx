'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  CAMPOS_DO_CONTADOR,
  contadorPedePin,
  corpoDoContador,
  corpoDosAjustes,
  DO_AVISO,
  errosDoContador,
  valoresDosAjustes,
  type AjustesDaAgenda,
  type FormularioDoContador,
  type ValorDoAjuste,
} from '@/lib/agenda-obrigacoes';
import { diaBr } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '../contas/leitura';
import { ComTelefone, Faixa, Par, Pares } from '../contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '../contas/pin';
import { Quadro } from './dialogos';
import { UmaPergunta } from './quadros';

// FINANCEIRO › IMPOSTOS E OBRIGAÇÕES › AJUSTES (protótipo `mockups/regem-agenda-obrigacoes.html`, aba "Ajustes"), só do presidente, no modelo
// de Configurações: o contador (o contato muda com o PIN), as datas que a loja confirma, a consulta oficial (que ainda não está em uso),
// quando avisar e a taxa da prefeitura, que a DMS mantém. O que a empresa responde uma vez só grava na hora; o resto espera a barra das
// alterações.

const ID = 'agenda-ajustes';
const AINDA_NAO = 'Ainda não está em uso. Até lá, o contador ou você confere no site, como hoje.';
const Cadeado = ({ children }: { children: React.ReactNode }) => <Selo quebrar>🔒 {children}</Selo>;

const escrito = (it: Ajuste, v: ValorDoAjuste | undefined): string =>
  it.tipo === 'chave' ? (v ? 'ligado' : 'desligado') : it.tipo === 'selecao' ? (it.opcoes?.find((o) => o.v === String(v))?.rotulo ?? String(v ?? '')) : String(v ?? '').trim() || 'em branco';

interface ASalvar {
  a: AjustesDaAgenda;
  valores: Record<string, ValorDoAjuste>;
  /** As chaves que mudaram. Vazio: é só a confirmação do contato que já está no cadastro. */
  mudaram: readonly string[];
  itens: readonly Ajuste[];
  aoFechar: () => void;
  aoSalvar: (a: AjustesDaAgenda) => void;
  /** Gravou uma parte, ou não se sabe: a tela lê de novo, e o que a pessoa mudou continua nela. */
  aoReler: (a: AjustesDaAgenda | null) => void;
}
const doContador = (valores: Record<string, ValorDoAjuste>): FormularioDoContador => {
  const [nome, quem, whatsapp, email] = CAMPOS_DO_CONTADOR.map((c) => String(valores[c] ?? ''));
  return { nome, quem, whatsapp, email };
};

/** "Salvar N alterações?", com o que muda. O contato vai primeiro: é o que pode ser recusado pelo PIN. */
function Salvar({ a, valores, mudaram, itens, aoFechar, aoSalvar, aoReler, p }: ASalvar & { p?: PinAberto }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const f = doContador(valores);
  const vaiContador = !mudaram.length || CAMPOS_DO_CONTADOR.some((c) => mudaram.includes(c));
  const pronto = !p || (p.completo && !p.travado);
  const enviar = async () => {
    if (enviando || !pronto) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    let atual = a;
    let gravou = false;
    try {
      if (vaiContador) {
        atual = (await apiAgenda.mudarContador(corpoDoContador(f, atual.contador.versao, p?.pin ?? null))).ajustes;
        gravou = true;
      }
      const corpo = corpoDosAjustes(atual, valores, mudaram);
      if (corpo) atual = (await apiAgenda.mudarAjustes(corpo)).ajustes;
      toast.success(p ? 'Salvo com o PIN.' : 'Ajustes salvos.');
      aoSalvar(atual);
    } catch (e) {
      if (p?.tratarErro(e)) return;
      const mudou = e instanceof ApiError && e.code === 'AJUSTES_MUDARAM';
      const frase = handleApiError(e, 'Não consegui salvar agora. Confira a internet e tente de novo.');
      // Metade gravada, os ajustes mudados por outra pessoa ou a resposta que não chegou: a tela mostra o que ficou de verdade (V142).
      if (gravou || mudou || !(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        toast.error(gravou ? `O contato do contador ficou salvo. Os outros ajustes, não: ${frase}` : frase, 9000);
        aoReler(gravou ? atual : null);
        return;
      }
      setErro(frase);
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return (
    <Quadro
      titulo={!mudaram.length ? 'Confirmar o contato do contador' : mudaram.length === 1 ? 'Salvar 1 alteração?' : `Salvar ${mudaram.length} alterações?`}
      botao={!mudaram.length ? 'Confirmar com o PIN' : p ? 'Salvar com o PIN' : 'Salvar'}
      pronto={pronto}
      envio={{ enviando, erro }}
      p={p}
      aoFechar={aoFechar}
      aoEnviar={() => void enviar()}
    >
      {mudaram.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5">
          {itens
            .filter((it) => mudaram.includes(it.id))
            .map((it) => (
              <li key={it.id} className="break-words">
                <b className="font-semibold">{it.rotulo}</b>: {escrito(it, valoresDosAjustes(a)[it.id])} → {escrito(it, valores[it.id])}
              </li>
            ))}
        </ul>
      ) : (
        <>
          <p>Com o PIN, você declara que este contato é mesmo do contador. É para ele que vão as perguntas e o mês.</p>
          <Pares>
            <Par rotulo="Escritório">{f.nome}</Par>
            <Par rotulo="WhatsApp">
              <ComTelefone texto={f.whatsapp} />
            </Par>
            {f.email && <Par rotulo="E-mail">{f.email}</Par>}
          </Pares>
        </>
      )}
      {p && <BlocoDoPin p={p} id={`${ID}-pin`} oQue="Mudar o contato do contador" aoConfirmar={() => void enviar()} />}
    </Quadro>
  );
}
function SalvarComPin(props: ASalvar) {
  return <Salvar {...props} p={usePin(apiAgenda.pin)} />;
}

export function TelaDeAjustes({ aoVoltar, aoAbrirMes, vez }: {
  aoVoltar: () => void;
  aoAbrirMes: (m: { mes: string; nome: string }) => void;
  /** Muda quando o mês é anotado por cima desta tela: ela lê de novo. */
  vez: number;
}) {
  const { l, carregar, trocar } = useLeitura<AjustesDaAgenda>(apiAgenda.ajustes, vez, 'Não consegui ler os ajustes agora.');
  /** Só o que a pessoa mudou e não salvou, por cima do que está gravado. */
  const [mexidos, setMexidos] = useState<Record<string, ValorDoAjuste>>({});
  const [salvando, setSalvando] = useState<'tudo' | 'contato' | null>(null);
  const [saindo, setSaindo] = useState(false);
  const lida = l.tipo === 'ok';
  // A tela trocou de lugar: quem usa teclado ou leitor de tela começa pelo título dela.
  useEffect(() => {
    if (lida) document.getElementById(`${ID}-titulo`)?.focus();
  }, [lida]);

  const voltar = (pendentes: number) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => (pendentes ? setSaindo(true) : aoVoltar())}>
        <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Voltar à agenda
      </Button>
      <span className={`min-w-0 break-words text-sm ${texto2}`}>Financeiro › Impostos e obrigações › Ajustes</span>
    </div>
  );
  if (l.tipo !== 'ok')
    return (
      <div className="space-y-4">
        {voltar(0)}
        {l.tipo === 'lendo' ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Carregando os ajustes…
            </p>
            <SkeletonList rows={5} />
          </div>
        ) : (
          <Falhou msg={l.msg} tentar={carregar} />
        )}
      </div>
    );

  const a = l.v;
  const salvos = valoresDosAjustes(a);
  const valores = { ...salvos, ...mexidos };
  const c = a.contador;
  const f = doContador(valores);
  const varias = a.regime.length > 1 || a.taxa.lojas.length > 1;
  const daEmpresa = a.perguntas.filter((p) => p.pergunta !== 'regime');
  const gravou = (nova: AjustesDaAgenda) => {
    trocar(nova);
    setMexidos({});
    setSalvando(null);
  };
  const reler = (nova: AjustesDaAgenda | null) => {
    if (nova) trocar(nova);
    else carregar();
    setSalvando(null);
  };

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'O contador',
      itens: [
        { id: 'nome', rotulo: 'Escritório', tipo: 'texto', maximo: 80, palavras: 'contador' },
        { id: 'quem', rotulo: 'Quem atende', tipo: 'texto', maximo: 60, opcional: true, palavras: 'contador' },
        {
          id: 'whatsapp', rotulo: 'Telefone do WhatsApp', tipo: 'texto', entrada: 'tel', maximo: 20, palavras: 'contador contato',
          ajuda: 'É para este número que vão as perguntas e o mês para conferir. Mudar pede o PIN ao salvar.',
        },
        { id: 'email', rotulo: 'E-mail', tipo: 'texto', entrada: 'email', maximo: 120, opcional: true, ajuda: 'Mudar pede o PIN ao salvar.', palavras: 'contador contato' },
        {
          id: 'misterPergunta', rotulo: 'O Mister pergunta ao contador por você', tipo: 'chave',
          ajuda: 'Com o seu toque, a cada pergunta, e com o texto à vista. Desligado, ele só monta o texto, e você manda do seu WhatsApp.',
        },
      ],
    },
    {
      titulo: 'As datas que a loja confirma',
      itens: [
        {
          id: 'regime', rotulo: 'Regime de imposto', tipo: 'livre', largo: true, palavras: 'simples nacional confirmar',
          desenhar: () => (
            <ul className="space-y-4">
              {a.regime.map((r) => {
                const pergunta = a.perguntas.find((p) => p.pergunta === 'regime' && p.lugar === r.lugar);
                return (
                  <li key={r.lugar} className="min-w-0 space-y-2 text-sm">
                    <p className="break-words">
                      {a.regime.length > 1 && <b>{r.escopo}: </b>}
                      <b className="font-semibold">{r.frase}</b>
                      <span className={`block text-xs ${texto2}`}>
                        {r.pede ?? (r.confirmadoEm ? `Confirmado pelo contador em ${diaBr(r.confirmadoEm)}. Muda com ele, em Financeiro › Configuração.` : 'O contador ainda não confirmou.')}
                      </span>
                    </p>
                    {pergunta && !r.confirmadoEm && r.cobre && <UmaPergunta p={pergunta} varias={false} doContador aoResponder={carregar} />}
                  </li>
                );
              })}
            </ul>
          ),
        },
        {
          id: 'diaDaGuia', rotulo: 'Quando o contador costuma mandar as guias', tipo: 'selecao', ajuda: 'Passou o dia e a guia não chegou, a obrigação vira "Guia não chegou".',
          opcoes: a.diasDaGuia.map((d) => ({ v: String(d), rotulo: `Até o dia ${d}` })),
        },
        {
          id: 'feriados', rotulo: 'Feriados da cidade', tipo: 'livre', palavras: 'dms calendário',
          ajuda: 'Da tabela da DMS. Contam no 5º dia útil do salário; no FGTS, feriado da cidade não muda nada.',
          desenhar: () => (
            <div className="space-y-2 text-sm">
              <Cadeado>A DMS mantém</Cadeado>
              {a.feriados.map((x) => (
                <p key={x.lojaId} className="break-words">
                  <b className="font-semibold">{x.loja}: </b>
                  {x.dias.length ? x.dias.map(diaBr).join(', ') : 'nenhum nos próximos meses.'}
                </p>
              ))}
            </div>
          ),
        },
        {
          id: 'conferirComContador', rotulo: 'Conferir o mês com o contador', tipo: 'chave', ajuda: 'A agenda do mês vai a ele, data por data, sem nenhum valor. O que ele responder vale mais do que a regra.',
        },
        {
          id: 'meses', rotulo: 'Os meses com o contador', tipo: 'livre', largo: true, palavras: 'conferir mandar',
          desenhar: () => (
            <ul className="space-y-2">
              {a.meses.map((m) => (
                <li key={m.mes} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                  <span className="min-w-0 flex-1 basis-56 break-words">
                    <b className="font-semibold">{m.nome.charAt(0).toUpperCase() + m.nome.slice(1)}:</b> {m.texto}
                  </span>
                  <Button type="button" size="sm" variant="outline" aria-label={`Abrir ${m.nome}`} onClick={() => aoAbrirMes({ mes: m.mes, nome: m.nome })}>
                    Abrir
                  </Button>
                </li>
              ))}
            </ul>
          ),
        },
        ...(daEmpresa.length
          ? [{
              id: 'perguntas', rotulo: 'O que a empresa responde uma vez só', tipo: 'livre' as const, largo: true, ajuda: 'Cada resposta põe ou tira a obrigação da agenda na hora.',
              palavras: daEmpresa.map((p) => p.texto).join(' '),
              desenhar: () => (
                <div className="space-y-4">
                  {daEmpresa.map((p) => (
                    <UmaPergunta key={`${p.lugar}-${p.pergunta}`} p={p} varias={varias} aoResponder={carregar} />
                  ))}
                </div>
              ),
            }]
          : []),
      ],
    },
    {
      titulo: 'A consulta oficial (Serpro)',
      nota: AINDA_NAO,
      itens: [
        {
          id: 'serpro', rotulo: 'Ver no Serpro se a guia saiu e se foi paga', tipo: 'chave', travado: 'Ainda não está em uso.',
          ajuda: 'Consulta R$ 0,24 e guia R$ 0,32, na primeira faixa. Só a agenda fica perto de R$ 0,72 por mês. O aviso de mudança é grátis. Nunca transmite declaração nem abre mensagem.',
        },
        {
          id: 'serpro-teto', rotulo: 'Teto por mês', tipo: 'livre', ajuda: 'Bateu no teto, a parte paga para, e fica só o aviso grátis.',
          desenhar: () => <p className="text-sm">Você escolhe quando a consulta entrar em uso.</p>,
        },
        {
          id: 'serpro-procuracao', rotulo: 'A procuração eletrônica', tipo: 'livre', ajuda: 'Ao CNPJ da DMS, no e-CAC. Sem ela, o Regem não chama e nada é cobrado.',
          desenhar: () => <p className="text-sm">Nada a fazer por enquanto.</p>,
        },
      ],
    },
    {
      titulo: 'Quando avisar',
      nota: 'Por onde cada aviso vai, você escolhe em Mister › Avisos e relatórios.',
      itens: [
        ...a.avisos.map((v): Ajuste =>
          typeof v.valor === 'boolean'
            ? { id: DO_AVISO + v.chave, rotulo: v.nome, ajuda: v.explica, tipo: 'chave' }
            : { id: DO_AVISO + v.chave, rotulo: v.nome, ajuda: v.explica, tipo: 'selecao', opcoes: v.opcoes.map((o) => ({ v: String(o.valor), rotulo: o.nome })) },
        ),
        {
          id: 'ultimo-dia', rotulo: 'O último dia seguro', tipo: 'livre', ajuda: 'Aviso obrigatório: sai mesmo com os avisos em pausa, com a primeira linha em texto fixo.',
          desenhar: () => <Cadeado>Sempre</Cadeado>,
        },
      ],
    },
    {
      titulo: 'A taxa da prefeitura',
      nota: 'A guia não vem pelo correio: é emitida no site da prefeitura. A data sai do papel guardado em Vencimentos ou da regra da cidade, que a DMS mantém.',
      itens: a.taxa.lojas.map((x) => ({
        id: `taxa-${x.lojaId}`, rotulo: x.loja, tipo: 'livre' as const, palavras: 'taxa prefeitura vencimentos dms',
        desenhar: () => (
          <div className="space-y-1.5 text-sm">
            <p className="break-words">{x.datas.length ? `Vence em ${x.datas.map(diaBr).join(', ')}` : (x.falta ?? 'Nenhuma data nos próximos meses.')}</p>
            {x.papel ? <p className={`text-xs ${texto2}`}>Do papel guardado em Vencimentos.</p> : x.datas.length > 0 && <Cadeado>A DMS mantém</Cadeado>}
          </div>
        ),
      })),
      depois: (
        <Link href={a.taxa.onde.rota} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-9 whitespace-normal')}>
          Abrir {a.taxa.onde.texto}
        </Link>
      ),
    },
  ];
  const itens = grupos.flatMap((g) => g.itens);
  const mudaram = alterados(grupos, valores, salvos);
  const mexeuNoContador = CAMPOS_DO_CONTADOR.some((k) => mudaram.includes(k));
  const pedePin = salvando === 'contato' || (mexeuNoContador && contadorPedePin(c, f));
  const Dialogar = pedePin ? SalvarComPin : Salvar;

  return (
    <div className="space-y-4">
      {voltar(mudaram.length)}
      {l.velha && <Falhou msg={`${l.velha} Estes são os da leitura de antes.`} tentar={carregar} />}
      <Ajustes
        id={ID}
        titulo="Ajustes da agenda"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, v) => setMexidos((m) => ({ ...m, [chave]: v }))}
        aoSalvar={() => setSalvando('tudo')}
        aoDescartar={() => setMexidos({})}
        erros={mexeuNoContador ? errosDoContador(f) : undefined}
        antes={
          c.contato !== 'confirmado' && !mexeuNoContador ? (
            <Faixa tom={c.contato === 'mudou' ? 'critico' : 'aviso'} titulo={c.contato === 'mudou' ? 'O contato do contador mudou' : c.contato === 'falta' ? 'Falta o contato do contador' : 'Confirme o contato do contador'}>
              <p>{c.texto}</p>
              {c.contato === 'mudou' && c.antes && (
                <Pares>
                  <Par rotulo="Confirmado antes">
                    <ComTelefone texto={[c.antes.numero, c.antes.email].filter(Boolean).join(' · ') || 'Sem contato'} />
                  </Par>
                  <Par rotulo="Agora">
                    <ComTelefone texto={[c.numero, c.email].filter(Boolean).join(' · ') || 'Sem contato'} />
                  </Par>
                </Pares>
              )}
              {c.contato !== 'falta' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal" onClick={() => setSalvando('contato')}>
                    {c.contato === 'mudou' ? 'O novo é mesmo dele: confirmar' : 'É este mesmo: confirmar com o PIN'}
                  </Button>
                  {c.contato === 'mudou' && c.antes && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-auto min-h-9 whitespace-normal"
                      onClick={() => setMexidos((m) => ({ ...m, whatsapp: c.antes?.numero ?? '', email: c.antes?.email ?? '' }))}
                    >
                      Voltar ao de antes
                    </Button>
                  )}
                </div>
              )}
            </Faixa>
          ) : undefined
        }
      />
      {a.oQueAconteceu.length > 0 && (
        <details className="rounded-md border border-border bg-card px-4 py-2 text-sm">
          <summary className="min-h-9 cursor-pointer py-1 font-semibold">O que mudou nos ajustes</summary>
          <ol className="space-y-2 py-2">
            {a.oQueAconteceu.map((e, i) => (
              <li key={`${e.em}-${i}`} className="break-words border-l-2 border-border pl-3">
                {e.texto}
              </li>
            ))}
          </ol>
        </details>
      )}

      {salvando && (
        <Dialogar
          a={a}
          valores={salvando === 'contato' ? salvos : valores}
          mudaram={salvando === 'contato' ? [] : mudaram}
          itens={itens}
          aoFechar={() => setSalvando(null)}
          aoSalvar={gravou}
          aoReler={reler}
        />
      )}
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoVoltar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">{mudaram.length === 1 ? 'Uma alteração ainda não foi salva. Se sair agora, ela se perde.' : `${mudaram.length} alterações ainda não foram salvas. Se sair agora, elas se perdem.`}</p>
        </Dialogo>
      )}
    </div>
  );
}

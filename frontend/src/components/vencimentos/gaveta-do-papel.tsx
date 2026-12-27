'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { toast } from '@/lib/toast';
import { ApiError } from '@/lib/api';
import { apiLeitor } from '@/lib/api-leitor';
import { aceitaAditivo, ehContaDeConsumo, semPapelNovo, type OrigemDaLeitura, type PapelDeOrigem } from '@/lib/guardar-papel';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { apiVencimentos, type OpcoesDeVencimentos, type PapelDetalhe } from '@/lib/api-vencimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SELO_DA_SITUACAO, dataCheia, mensagemDoErro, quantoFalta, tamanhoDoArquivo } from './partes';
import { Faixa, Linha, Secao, abrirArquivo } from './pecas';
import { DialogoRenovar } from './dialogo-renovar';
import { NormaDaRegra } from './regra-da-cidade';
import type { Preenchido } from './gaveta-guardar';
import { DialogoEncerrar, type ComoResolveu } from './leitor/dialogo-encerrar';
import { Aditivos, AsDatas, FaixaDoPapelLido, FaixaDoResolvido, OPagamentoDaConta, OQueOPapelDiz, ParaConferirNoPapel, SemFicha } from './leitor/papel-lido';

// VENCIMENTOS — a gaveta de UM papel (protótipo `mockups/regem-vencimentos.html`, "Abrir"): a faixa da situação, o papel
// (número, órgão, as duas datas, de onde vem o prazo), "Ver o arquivo" (a abertura fica anotada no servidor), a regra da
// cidade com a norma (fase V3), quem cuida e quem abre, as renovações anteriores e "O que aconteceu". No rodapé: "Estou
// resolvendo", "Abrir pedido de manutenção" (só nos papéis de segurança), "Já renovei" (só com o comprovante — VD-3),
// "Editar" e, para o presidente, "Apagar" (VD-7). Com o leitor de documentos ligado, o papel lido troca "O papel" pelas datas, o que
// conferir e o que ele diz (`leitor/papel-lido.tsx`), e o auto de infração se resolve em vez de se renovar.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; p: PapelDetalhe };

export function GavetaDoPapel({
  id,
  opcoes,
  aoFechar,
  aoMudar,
  aoAbrirOutro,
  aoEditar,
  aoGuardarAMarca,
  aoLer,
  aoAbrirNaFiscalizacao,
}: {
  id: string;
  /** `null` = as opções ainda não vieram (ou a leitura falhou): o papel abre, e "Editar" e "Guardar" ficam travados. */
  opcoes: OpcoesDeVencimentos | null;
  aoFechar: () => void;
  aoMudar: () => void;
  aoAbrirOutro: (id: string) => void;
  aoEditar: (p: PapelDetalhe) => void;
  aoGuardarAMarca: (p: Preenchido) => void;
  /** Com o leitor de documentos ligado: "Ler agora", corrigir os campos, o papel novo e o aditivo abrem na gaveta dele. */
  aoLer: (o: OrigemDaLeitura) => void;
  /** Só com a Fiscalização ligada: o prazo, a entrega e a decisão do auto ficam lá. */
  aoAbrirNaFiscalizacao?: (id: string) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [fazendo, setFazendo] = useState<string | null>(null);
  const [renovar, setRenovar] = useState(false);
  const [apagar, setApagar] = useState(false);
  const [resolver, setResolver] = useState<ComoResolveu | null>(null);
  const ler = useRef(soAMaisNova()).current;

  /** `naTela`: o papel continua à vista enquanto a leitura nova não chega. */
  const carregar = useCallback((naTela = false) => {
    if (!naTela) setEstado({ tipo: 'carregando' });
    ler(
      () => apiVencimentos.detalhe(id),
      (p) => setEstado({ tipo: 'pronto', p }),
      (e) => setEstado({ tipo: 'erro', msg: mensagemDoErro(e, 'Não consegui abrir este papel agora.') }),
    );
  }, [id, ler]);
  useEffect(() => carregar(), [carregar]);

  /** Uma ação da gaveta: o aviso, a lista relida e o papel relido. Diz se deu certo. */
  const agir = async (qual: string, fazer: () => Promise<unknown>, ok: string, naTela = false): Promise<boolean> => {
    setFazendo(qual);
    try {
      await fazer();
      toast.success(ok);
      aoMudar();
      carregar(naTela);
      return true;
    } catch (e) {
      toast.error(mensagemDoErro(e, 'Não deu certo agora. Tente de novo.'));
      // Alguém mexeu no papel depois de a tela o mostrar.
      if (e instanceof ApiError && e.code === 'VENCIMENTO_MUDOU') carregar(true);
      return false;
    } finally {
      setFazendo(null);
    }
  };

  const p = estado.tipo === 'pronto' ? estado.p : null;
  const presidente = opcoes?.nivel === 'presidente';
  const titulo = p ? p.nome : 'Papel';
  const leitor = opcoes?.leitor ?? null;
  const leitura = p?.leitura ?? null;
  const lida = leitura?.situacao === 'lida' ? leitura : null;
  const comCampos = !!lida?.ficha?.campos.length;
  const deOrigem = (d: PapelDetalhe): PapelDeOrigem => ({ id: d.id, nome: d.nome, tipo: d.tipo, unidadeId: d.unidadeId, loja: d.loja, mime: d.arquivo?.mime ?? null });

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando') {
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">Abrindo o papel…</p>
        <SkeletonList rows={3} />
      </div>
    );
  } else if (estado.tipo === 'erro') {
    corpo = (
      <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">{estado.msg}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => carregar()}>
          Tentar de novo
        </Button>
      </div>
    );
  } else {
    const p = estado.p;
    const saude = p.categoria === 'saude';
    const sit = p.situacao;
    const renovado = !!p.substituidoEm;
    const ocupado = fazendo !== null;
    let faixa: React.ReactNode = null;
    if (p.encerrado)
      faixa = (
        <FaixaDoResolvido p={p} ocupado={ocupado} aoDesfazer={() => void agir('reabrir', () => apiLeitor.reabrir(p.id, p.encerrado!.em), 'Desfeito. O auto volta a pedir atenção.', true)} />
      );
    else if (lida && !renovado && sit !== 'andamento') faixa = <FaixaDoPapelLido p={p} leitura={lida} />;
    else if (renovado) faixa = <Faixa tom="neutro" titulo="Papel renovado">Este é um papel anterior. O que vale agora é o papel novo.</Faixa>;
    else if (p.marca === 'faltando')
      faixa = <Faixa tom="neutro" titulo="Faltando">A loja marcou que precisa ter, e ninguém guardou ainda.</Faixa>;
    else if (sit === 'vencido') faixa = <Faixa tom="critico" titulo={`Venceu em ${dataCheia(p.venceEm)}`}>A loja está sem este papel em dia.</Faixa>;
    else if (sit === 'passou')
      faixa = (
        <Faixa tom="aviso" titulo={`O último dia seguro foi ${dataCheia(p.diaSeguro)}`}>
          O papel ainda vale até {dataCheia(p.venceEm)}, mas o tempo normal de resolver já não cabe.
        </Faixa>
      );
    else if (sit === 'andamento')
      faixa = (
        <Faixa tom="info" titulo="Em andamento">
          {p.andamentoPorNome ? `${p.andamentoPorNome} disse` : 'Alguém disse'}
          {p.andamentoDesde ? ` em ${dataHoraNaLoja(p.andamentoDesde, { day: '2-digit', month: '2-digit', year: 'numeric' })}` : ''} que está resolvendo. Continua contando até o comprovante chegar.
        </Faixa>
      );
    corpo = (
      <div className="space-y-4">
        <div className="space-y-2">
          {faixa ?? (sit && sit !== 'sem_ler' ? <Selo tom={SELO_DA_SITUACAO[sit].tom}>{SELO_DA_SITUACAO[sit].rotulo}</Selo> : null)}
          {leitura?.situacao === 'sem_ler' && (
            <SemFicha leitura={leitura} ocupado={ocupado} aoLer={leitor ? () => aoLer({ de: 'papel', papel: deOrigem(p), leitura, corrigir: false }) : null} />
          )}
          {p.aditivoDe && (
            <p className="break-words text-sm">
              Aditivo de{' '}
              <button
                type="button"
                className="min-h-11 rounded-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => aoAbrirOutro(p.aditivoDe!.id)}
              >
                {p.aditivoDe.nome}
              </button>
            </p>
          )}
          {p.observacao && <p className="text-sm">{p.observacao}</p>}
        </div>

        {leitura && <AsDatas p={p} leitura={leitura} aoAbrirOutro={aoAbrirOutro} />}
        {lida && !p.encerrado && <ParaConferirNoPapel p={p} leitura={lida} ocupado={ocupado} agir={(qual, fazer, ok) => agir(qual, fazer, ok, true)} />}
        {lida && comCampos ? (
          <OQueOPapelDiz p={p} leitura={lida} aoCorrigir={leitor && !p.encerrado ? () => aoLer({ de: 'papel', papel: deOrigem(p), leitura: lida, corrigir: true }) : null} />
        ) : (
          <Secao titulo="O papel">
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
              {saude ? (
                <Linha rotulo="De quem é">{p.pessoa ?? '—'}</Linha>
              ) : (
                <>
                  <Linha rotulo="Número">{p.numero ?? '—'}</Linha>
                  <Linha rotulo="Órgão ou empresa">{p.orgao ?? '—'}</Linha>
                </>
              )}
              <Linha rotulo="Vence em">
                {p.venceEm ? (
                  <>
                    <span className="font-mono">{dataCheia(p.venceEm)}</span>
                    {!renovado && <span className={texto2}> ({quantoFalta(p.venceEm, p.hoje)})</span>}
                  </>
                ) : p.marca === 'faltando' ? (
                  '—'
                ) : (
                  'Sem validade'
                )}
              </Linha>
              <Linha rotulo="Último dia seguro">
                {p.diaSeguro ? (
                  <>
                    <span className="font-mono">{dataCheia(p.diaSeguro)}</span> · {p.folgaDias} {p.folgaDias === 1 ? 'dia' : 'dias'} antes
                    {p.folgaDaDms !== null && p.folgaDaDms !== p.folgaDias && !(aoAbrirNaFiscalizacao && p.tipo === 'auto_infracao') && <span className={texto2}> (a DMS sugere {p.folgaDaDms})</span>}
                  </>
                ) : (
                  '—'
                )}
              </Linha>
              <Linha rotulo="De onde vem o prazo">{p.deOndeVemOPrazo}</Linha>
              <Linha rotulo="Tipo">{p.categoriaNome}</Linha>
              <Linha rotulo="Loja">{p.loja}</Linha>
            </dl>
            {saude ? (
              <p className={`text-sm ${texto2}`}>Papel de saúde não fica no Regem: só a data.</p>
            ) : p.arquivo ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => abrirArquivo(p.id, p.arquivo!.nome)}>
                  Ver o arquivo
                </Button>
                <span className={`text-xs ${texto2}`}>
                  {p.arquivo.nome} · {tamanhoDoArquivo(p.arquivo.bytes)}. A abertura fica anotada.
                </span>
              </div>
            ) : p.marca === 'guardado' ? (
              <p className={`text-sm ${texto2}`}>Sem o arquivo: só a data foi anotada. Guarde a foto em "Editar".</p>
            ) : null}
          </Secao>
        )}
        {leitura && <OPagamentoDaConta tipo={p.tipo} />}
        {leitura && !p.aditivoDe && !lida?.suspeito && aceitaAditivo(p.tipo) && (
          <Aditivos aditivos={p.aditivos ?? []} aoAbrirOutro={aoAbrirOutro} aoGuardar={leitor ? () => aoLer({ de: 'aditivo', papel: deOrigem(p) }) : null} />
        )}

        {!renovado && (p.regra || p.semRegra) && (
          <Secao titulo="A regra da cidade">
            {p.regra ? (
              <>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
                  <Linha rotulo="Prazo">{p.regra.prazo}</Linha>
                  <Linha rotulo="Onde vale">{p.regra.onde}</Linha>
                  <Linha rotulo="Norma">
                    <NormaDaRegra regra={p.regra} />
                  </Linha>
                  <Linha rotulo="Conferida em">
                    <span className="font-mono">{dataCheia(p.regra.conferidaEm)}</span>
                  </Linha>
                </dl>
                {p.regra.observacao && <p className="text-sm">{p.regra.observacao}</p>}
                <p className={`text-sm ${texto2}`}>Vale a data escrita no papel. A regra só ajuda a conferir.</p>
              </>
            ) : (
              <p className={`text-sm ${texto2}`}>{p.semRegra}</p>
            )}
          </Secao>
        )}

        <Secao titulo="Quem cuida e quem abre">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
            <Linha rotulo="Quem cuida">{p.quemCuida ?? 'Ninguém escolhido'}</Linha>
            <Linha rotulo="Quem abre">{p.quemAbreNaTela}</Linha>
          </dl>
          {p.manutencaoPedida && <p className={`text-sm ${texto2}`}>Há um pedido de manutenção ligado a este papel (Tarefas › Pedidos de manutenção).</p>}
        </Secao>

        {p.historico.length > 0 && (
          <Secao titulo="Papéis anteriores">
            <ul className="space-y-2">
              {p.historico.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 basis-48">
                    Vencia em <span className="font-mono">{dataCheia(h.venceEm)}</span>
                    {h.substituidoEm && <span className={texto2}> · renovado em {dataHoraNaLoja(h.substituidoEm, { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>}
                    {h.apagado && <span className={texto2}> · apagado</span>}
                  </span>
                  {!h.apagado && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => aoAbrirOutro(h.id)}>
                      Abrir
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Secao>
        )}

        <Secao titulo="O que aconteceu">
          {p.trilha.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {p.trilha.map((t, i) => (
                <li key={`${t.em}-${i}`}>
                  {t.frase}
                  {t.quem ? ` — ${t.quem}` : ''}, <span className={texto2}>{dataHoraNaLoja(t.em, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={`text-sm ${texto2}`}>Nada anotado ainda.</p>
          )}
        </Secao>
      </div>
    );
  }

  // O rodapé segue a situação do papel.
  let rodape: React.ReactNode = null;
  if (p) {
    const ocupado = fazendo !== null;
    const vivo = p.marca === 'guardado' && !p.substituidoEm;
    const botoes: React.ReactNode[] = [];
    if (p.marca === 'faltando' && !p.substituidoEm) {
      botoes.push(
        <Button
          key="nsa"
          type="button"
          variant="outline"
          disabled={ocupado}
          onClick={() =>
            agir('nsa', () => apiVencimentos.marcarPrecisa({ unidadeId: p.unidadeId, tipo: p.tipo, marca: 'nao_se_aplica' }), 'Saiu da conta. Você pode pôr de volta em "O que esta loja precisa ter".').then((deu) => deu && aoFechar())
          }
        >
          Não se aplica
        </Button>,
        <Button key="guardar" type="button" disabled={ocupado || !opcoes} onClick={() => aoGuardarAMarca({ unidadeId: p.unidadeId, tipo: p.tipo })}>
          Guardar o papel
        </Button>,
      );
    }
    if (vivo) {
      if (presidente)
        botoes.push(
          <Button key="apagar" type="button" variant="ghost" disabled={ocupado} onClick={() => setApagar(true)}>
            Apagar
          </Button>,
        );
      botoes.push(
        <Button key="editar" type="button" variant="outline" disabled={ocupado || !opcoes} onClick={() => aoEditar(p)}>
          Editar
        </Button>,
      );
      // O auto resolvido não pede mais nada, e a conta de consumo se paga em Contas a pagar.
      const semResolver = !!p.encerrado || (!!leitura && ehContaDeConsumo(p.tipo));
      if (p.venceEm && !p.andamentoDesde && !semResolver)
        botoes.push(
          <Button key="resolvendo" type="button" variant="outline" disabled={ocupado} onClick={() => agir('resolvendo', () => apiVencimentos.resolvendo(p.id), 'Em andamento. Continua contando até o comprovante.')}>
            {fazendo === 'resolvendo' ? 'Anotando…' : 'Estou resolvendo'}
          </Button>,
        );
      if (p.categoria === 'seguranca' && !p.manutencaoPedida)
        botoes.push(
          <Button
            key="manutencao"
            type="button"
            variant="outline"
            disabled={ocupado}
            onClick={() => agir('manutencao', () => apiVencimentos.manutencao(p.id), 'Pedido de manutenção aberto e ligado a este papel.')}
          >
            {fazendo === 'manutencao' ? 'Abrindo…' : 'Abrir pedido de manutenção'}
          </Button>,
        );
      if (leitor && p.tipo === 'auto_infracao' && !p.encerrado && !lida?.suspeito)
        botoes.push(
          <Button key="multa" type="button" variant="outline" disabled={ocupado} onClick={() => setResolver('multa')}>
            Já paguei a multa
          </Button>,
          <Button key="defesa" type="button" disabled={ocupado} onClick={() => setResolver('defesa')}>
            Já entreguei a defesa
          </Button>,
        );
      // O guardado como suspeito não é papel de fiscal: ele não está na lista de lá.
      const naFiscalizacao = p.tipo === 'auto_infracao' && !lida?.suspeito ? aoAbrirNaFiscalizacao : undefined;
      if (naFiscalizacao)
        botoes.push(
          <Button key="fiscal" type="button" disabled={ocupado} onClick={() => naFiscalizacao(p.id)}>
            Abrir em Fiscalização
          </Button>,
        );
      // Com o leitor ligado, o auto e a conta não têm papel novo, e o que se renova é o contrato, não o aditivo dele.
      const renova = !naFiscalizacao && (!leitor || (!semPapelNovo(p.tipo) && !p.aditivoDe));
      if (p.venceEm && renova)
        botoes.push(
          <Button
            key="renovei"
            type="button"
            disabled={ocupado}
            onClick={() => (leitor?.lerInteiro && leitor.familias[p.tipo] ? aoLer({ de: 'renova', papel: deOrigem(p) }) : setRenovar(true))}
          >
            Já renovei
          </Button>,
        );
    }
    if (!botoes.length)
      botoes.push(
        <Button key="fechar" type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>,
      );
    rodape = <>{botoes}</>;
  }

  return (
    <>
      <Gaveta titulo={titulo} aoFechar={aoFechar} rodape={rodape} media>
        {p && <p className={`-mt-2 mb-3 text-sm ${texto2}`}>{`${p.loja} · ${p.categoriaNome}`}</p>}
        {corpo}
      </Gaveta>
      {renovar && p && (
        <DialogoRenovar
          papel={p}
          aoFechar={() => setRenovar(false)}
          aoRenovar={(novoId) => {
            setRenovar(false);
            aoMudar();
            aoAbrirOutro(novoId);
          }}
        />
      )}
      {resolver && p && (
        <DialogoEncerrar
          p={p}
          como={resolver}
          aoFechar={() => setResolver(null)}
          aoMudar={() => {
            setResolver(null);
            aoMudar();
            carregar(true);
          }}
        />
      )}
      {apagar && p && (
        <Dialogo
          titulo="Apagar este papel?"
          alerta
          aoFechar={() => setApagar(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setApagar(false)}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={fazendo !== null}
                onClick={async () => {
                  setFazendo('apagar');
                  try {
                    await apiVencimentos.apagar(p.id);
                    toast.success('Papel apagado. O arquivo saiu do Regem.');
                    setApagar(false);
                    aoMudar();
                    aoFechar();
                  } catch (e) {
                    toast.error(mensagemDoErro(e, 'Não deu para apagar agora. Tente de novo.'));
                  } finally {
                    setFazendo(null);
                  }
                }}
              >
                {fazendo === 'apagar' ? 'Apagando…' : 'Apagar o papel'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {p.nome} · {p.loja}. O arquivo sai do Regem agora e o papel sai da lista e dos avisos. A anotação de que ele foi apagado fica no histórico.
            {!!p.aditivos?.length && ' Os aditivos dele continuam guardados, cada um como um papel à parte.'}
          </p>
        </Dialogo>
      )}
    </>
  );
}

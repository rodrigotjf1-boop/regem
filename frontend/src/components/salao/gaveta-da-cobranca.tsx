'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Valor } from '@/components/lucro/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { fraseDoMandado } from '@/lib/curso-e-recados';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { diaBr, diaCurto, emReais, plural, topoDaCobranca, type AbaDasCobrancas, type CobrancaNaTela, type LojaNasCobrancas, type TipoDeCobranca } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { EscreverRecado } from './mandar-o-recado';
import { AFaixa, ALei, mudouNoMeio } from './pecas';

// A GAVETA DE UMA COBRANÇA: o que aconteceu, em quais contas, quanto e o que fazer. Decidir aqui só anota: devolver é na tela da conta, com a
// senha de sempre, e o item sai da venda em Cadastros › Cardápio.

const CORPO = 'salao-cobranca';
const LINK_DO_PE = cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE);
/** O que vem do jeito de trabalhar, e uma aula de 2 minutos ajuda a não repetir. */
const DO_JEITO_DE_TRABALHAR: readonly TipoDeCobranca[] = ['balcao', 'multa', 'couvert', 'sem_pedir'];

export function GavetaDaCobranca({
  c,
  hoje,
  presidente,
  podeGravar,
  equipe,
  treino,
  voltarPara,
  aoFechar,
  aoGravar,
  aoReler,
}: {
  c: CobrancaNaTela;
  /** O dia de hoje na loja da cobrança. */
  hoje: string;
  presidente: boolean;
  podeGravar: boolean;
  /** Quem pode receber a pergunta. */
  equipe: LojaNasCobrancas['equipe'];
  /** As aulas de 2 minutos estão ligadas. */
  treino: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (aba: AbaDasCobrancas) => void;
  aoReler: () => void;
}) {
  const [decidindo, setDecidindo] = useState<'resolvida' | 'naoera' | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const desfazer = useEnvio();
  const mudou = (e: ApiError) => mudouNoMeio(e, { aoFechar, reler: aoReler });
  const gravou = (frase: string) => (aba: AbaDasCobrancas) => {
    toast.success(frase);
    aoFechar();
    aoGravar(aba);
  };
  const d = c.decisao;
  return (
    <>
      <Gaveta
        titulo={c.nome}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {!d && c.tipo === 'precos' && (
              <Link href="/produtos" className={LINK_DO_PE}>
                Abrir o cardápio de papel
              </Link>
            )}
            {!d && c.item?.aVenda && (
              <Link href="/produtos" className={LINK_DO_PE}>
                Abrir o cardápio
              </Link>
            )}
            {!d && c.totalDeContas > 0 && c.tipo !== 'precos' && c.tipo !== 'sem_pedir' && (
              <Link href="/cupons" className={LINK_DO_PE}>
                Abrir as contas
              </Link>
            )}
            {!d && podeGravar && (
              <>
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDecidindo('naoera')}>
                  Não era erro
                </Button>
                <Button type="button" className={BOTAO_DO_PE} onClick={() => setDecidindo('resolvida')}>
                  Já resolvi
                </Button>
              </>
            )}
            {d && podeGravar && (
              <Button
                type="button"
                variant="outline"
                className={BOTAO_DO_PE}
                disabled={desfazer.enviando}
                onClick={() => void desfazer.mandar({ id: c.id }, () => apiSalao.desfazerDecisao(c.id, { lojaId: c.lojaId }), gravou('Desfeito. A cobrança voltou para a lista.'), mudou)}
              >
                {desfazer.enviando ? 'Um instante…' : 'Desfazer a decisão'}
              </Button>
            )}
          </>
        }
      >
        <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none">
          <p className="break-words text-sm">
            {c.loja}, {diaBr(c.dia, hoje)}
          </p>
          <AFaixa faixa={topoDaCobranca(c)} />
          {desfazer.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
              {desfazer.erro}
            </p>
          )}
          {d && (
            <Secao titulo="O que foi decidido">
              <p className="break-words text-sm">{d.motivo ?? 'Resolvida, sem anotação.'}</p>
              <p className={`break-words text-xs ${texto2}`}>{[d.porNome, `em ${diaBr(hojeNaLoja(new Date(d.em)), hoje)}`].filter(Boolean).join(', ')}</p>
            </Secao>
          )}
          <Secao titulo="O que aconteceu">
            <p className="break-words text-sm">{c.oque}</p>
          </Secao>
          <Secao titulo="Quanto">
            <Pares>
              <Par rotulo="Contas">{c.quantas}</Par>
              {presidente && !!c.aMais && (
                <Par rotulo="Cobrado a mais">
                  <Valor forte>{emReais(c.aMais)}</Valor>
                </Par>
              )}
              {c.precos && (
                <>
                  <Par rotulo="Na porta">
                    <Valor>{emReais(c.precos.porta)}</Valor>
                  </Par>
                  <Par rotulo="Na conta">
                    <Valor>{emReais(c.precos.conta)}</Valor>
                  </Par>
                </>
              )}
            </Pares>
            {!presidente && <Dica>O valor quem vê é o presidente.</Dica>}
          </Secao>
          {c.contas.length > 0 && (
            <Secao titulo="Quais contas">
              <ul className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                {c.contas.map((x) => (
                  <li key={x.id} className="break-words">
                    {diaCurto(x.dia)}, às {x.hora}
                    {x.mesa ? `, mesa ${x.mesa}` : ''}
                  </li>
                ))}
              </ul>
              {c.totalDeContas > c.contas.length && <Dica>E mais {plural(c.totalDeContas - c.contas.length, 'conta', 'contas')}.</Dica>}
            </Secao>
          )}
          <Secao titulo="O que fazer">
            <p className="break-words text-sm">{c.faz}</p>
            {!d && c.totalDeContas > 0 && c.tipo !== 'precos' && c.tipo !== 'sem_pedir' && <Dica>A conta se acha em PDV · Balcão › Cupons, pelo dia e pela hora.</Dica>}
          </Secao>
          {!d && (c.perguntada || (podeGravar && equipe.length > 0)) && (
            <Secao titulo="Quem sabe o que aconteceu">
              <ul className={LINHAS}>
                <Linha titulo={c.perguntada ? fraseDoMandado(c.perguntada, hoje) : 'Ninguém foi perguntado'} detalhe="A pergunta chega em Tarefas, e a resposta é com você.">
                  {podeGravar && equipe.length > 0 && <BotaoDaLinha rotulo="Perguntar" de={c.nome} aoClicar={() => setPerguntando(true)} />}
                </Linha>
              </ul>
            </Secao>
          )}
          {treino && !d && DO_JEITO_DE_TRABALHAR.includes(c.tipo) && (
            <Secao titulo="Para não repetir">
              <p className="break-words text-sm">
                Uma aula de 2 minutos sobre isso, tirada do procedimento da casa, ajuda quem está no caixa.{' '}
                <Link href={`/docs?aba=treinos&loja=${encodeURIComponent(c.lojaId)}`} className="font-semibold underline underline-offset-2">
                  Ver as aulas
                </Link>
              </p>
            </Secao>
          )}
          {c.regra && (
            <Secao titulo="De onde vem a regra">
              <ALei regra={c.regra} />
            </Secao>
          )}
          <Secao titulo="O que eu não faço">
            <p className="break-words text-sm">Não tiro nem ponho nada na conta do cliente.</p>
          </Secao>
        </div>
      </Gaveta>
      {perguntando && (
        <EscreverRecado
          titulo="Perguntar a quem sabe"
          equipe={equipe.map((p) => ({ id: p.id, nome: p.nome, apoio: p.funcao }))}
          textoPronto={c.pergunta}
          dica="A pessoa lê em Tarefas, no Regem, e toca em Vi. A resposta é com você: ela não fica guardada aqui."
          feito={(nome) => `Mandada a ${nome}.`}
          mandar={(corpo) => apiSalao.perguntar({ lojaId: c.lojaId, tipo: c.tipo, chave: c.chave, ...corpo })}
          voltarPara={CORPO}
          aoFechar={() => setPerguntando(false)}
          aoErro={mudou}
          aoMandar={() => {
            setPerguntando(false);
            aoReler();
          }}
        />
      )}
      {decidindo && <Decidir c={c} situacao={decidindo} aoFechar={() => setDecidindo(null)} aoGravar={gravou('Guardado.')} aoErro={mudou} />}
    </>
  );
}

function Decidir({
  c,
  situacao,
  aoFechar,
  aoGravar,
  aoErro,
}: {
  c: CobrancaNaTela;
  situacao: 'resolvida' | 'naoera';
  aoFechar: () => void;
  aoGravar: (aba: AbaDasCobrancas) => void;
  aoErro: (e: ApiError) => boolean;
}) {
  const id = useId();
  const envio = useEnvio();
  const [motivo, setMotivo] = useState('');
  const dito = motivo.trim();
  const naoEra = situacao === 'naoera';
  const pronto = dito.length >= 3 || (!naoEra && !dito);
  const enviar = () => {
    if (!pronto) return;
    const corpo = { lojaId: c.lojaId, tipo: c.tipo, chave: c.chave, ate: c.ate, situacao, ...(dito ? { motivo: dito } : {}) };
    void envio.mandar(corpo, (chave) => apiSalao.decidir({ ...corpo, id: chave }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={naoEra ? 'Não era erro' : 'Já resolvi'} confirmar="Guardar" pronto={pronto} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-motivo`}>{naoEra ? 'O que aconteceu' : 'O que você fez (se quiser anotar)'}</Label>
        <textarea
          id={`${id}-motivo`}
          rows={3}
          maxLength={300}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder={naoEra ? 'Exemplo: os clientes estavam desde o show' : 'Exemplo: devolvi as duas contas e falei com o caixa'}
          className={AREA_DE_TEXTO}
          data-foco-inicial
        />
      </div>
      <Dica>
        Fica anotado com o seu nome. {naoEra ? 'Eu paro de avisar deste caso.' : 'Sai da lista do que conferir.'}
        {c.tipo !== 'sem_pedir' && c.ate && ' Se uma conta nova sair com a mesma cobrança, ela aparece de novo.'}
      </Dica>
    </QuadroDoEnvio>
  );
}

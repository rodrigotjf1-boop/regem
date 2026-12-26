'use client';

import { useId, useRef, useState } from 'react';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import {
  CADASTRO_EM_BRANCO,
  corpoDoEquipamentoMudado,
  corpoDoEquipamentoNovo,
  doCadastro,
  ehExposto,
  faltaNoEquipamento,
  horasDitas,
  limparGrau,
  trocarOSinal,
  type AjustesNaTela,
  type CadastroDoEquipamento,
  type EquipamentoNoCadastro,
  type TipoDeEquipamento,
} from '@/lib/cozinha';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { CamposDeHora } from './campos-de-hora';
import { useAberto } from './ganchos';
import { Escolha, RegraComFonte } from './pecas';

// INCLUIR OU MUDAR UM EQUIPAMENTO DA COZINHA: o nome, o tipo, as horas e a faixa. As horas são as da loja e a faixa é a da regra, a não ser
// que ele tenha as próprias. A faixa própria só aperta: quem confere é o servidor. Mudar as horas vale daqui para a frente.

/** O cadastro mudou enquanto a gaveta estava aberta: a lista relê, e a pessoa começa do que está lá agora. */
const RELER: ReadonlySet<string> = new Set(['EQUIPAMENTO_MUDOU', 'EQUIPAMENTO_JA_CADASTRADO', 'EQUIPAMENTO_NAO_ENCONTRADO', 'LOJA_NAO_ENCONTRADA']);

export function GavetaDoCadastro({
  e,
  d,
  aoSalvar,
  aoReler,
  aoFechar,
}: {
  /** Nulo = incluir. */
  e: EquipamentoNoCadastro | null;
  d: AjustesNaTela;
  /** O servidor devolve os ajustes inteiros, já com a mudança. */
  aoSalvar: (novo: AjustesNaTela) => void;
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const [campoDoNome, campoDe, campoAte, campoDoLimite] = [useId(), useId(), useId(), useId()];
  const [c, setC] = useState<CadastroDoEquipamento>(() => (e ? doCadastro(e) : CADASTRO_EM_BRANCO));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // O id nasce com a gaveta: sem resposta, salvar de novo não cadastra outro.
  const id = useRef('');
  id.current ||= uuid();
  const aberto = useAberto();
  const mudar = (campos: Partial<CadastroDoEquipamento>) => {
    setErro('');
    setC((antes) => ({ ...antes, ...campos }));
  };
  const tipo = d.opcoes.tipos.find((t) => t.id === c.tipo) ?? null;
  const exposto = ehExposto(c.tipo);

  async function salvar() {
    if (salvando) return;
    const mudado = e && corpoDoEquipamentoMudado(e, c);
    if (e && !mudado) return aoFechar();
    // O mínimo por dia só é conferido nas horas que estão mudando: o nome se corrige sem mexer nelas.
    const falta = faltaNoEquipamento(c, mudado && !('horas' in mudado) ? null : d.opcoes.minimoDeVezes);
    if (falta) return setErro(falta);
    setSalvando(true);
    setErro('');
    try {
      const novo = e && mudado ? await apiCozinha.mudarEquipamento(e.id, mudado) : await apiCozinha.incluirEquipamento(corpoDoEquipamentoNovo(id.current, d.loja.id, c));
      toast.success(e ? 'Equipamento salvo.' : 'Equipamento incluído.');
      aoSalvar(novo);
      if (aberto.current) aoFechar();
    } catch (x) {
      const motivo = handleApiError(x, 'Não consegui salvar agora. Tente de novo.');
      const releia = x instanceof ApiError && !!x.code && RELER.has(x.code);
      if (releia) aoReler();
      if (aberto.current && !releia) return setErro(motivo);
      toast.error(motivo, 9000);
      if (aberto.current) aoFechar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      titulo={e ? e.nome : 'Incluir equipamento'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={salvando} onClick={() => void salvar()}>
            {salvando ? 'Salvando…' : e ? 'Salvar' : 'Incluir'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1.5">
          <Label htmlFor={campoDoNome}>Nome</Label>
          <Input id={campoDoNome} data-foco-inicial={e ? undefined : true} autoComplete="off" maxLength={60} value={c.nome} placeholder="Exemplo: geladeira dos molhos" onChange={(ev) => mudar({ nome: ev.target.value })} />
        </div>
        <Escolha
          rotulo="Tipo"
          opcoes={d.opcoes.tipos.map((t) => ({ id: t.id, nome: t.nome, texto: t.temDeFicar }))}
          valor={(c.tipo || null) as TipoDeEquipamento | null}
          aoMudar={(t) => mudar({ tipo: t })}
        />
        {tipo && (
          <>
            <Secao titulo="Horas de medir">
              <Escolha
                rotulo="Quando medir"
                opcoes={[
                  exposto
                    ? { id: 'loja', nome: 'Do começo ao fim do serviço', texto: d.ajustes.expostoMinutos === 60 ? 'A cada hora.' : 'A cada 2 horas.' }
                    : { id: 'loja', nome: 'As horas da loja', texto: `${horasDitas(d.ajustes.horasFrio)}.` },
                  { id: 'proprias', nome: 'Outras horas, só deste equipamento' },
                ]}
                valor={c.proprias ? 'proprias' : 'loja'}
                aoMudar={(q) => mudar(q === 'proprias' ? { proprias: true, horas: c.horas.length ? c.horas : [''], servicoDe: '', servicoAte: '' } : { proprias: false })}
              />
              {c.proprias && <CamposDeHora rotulo="As horas deste equipamento" horas={c.horas} maximo={24} aoMudar={(horas) => mudar({ horas })} />}
              {exposto && !c.proprias && (
                <div className="flex flex-wrap gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={campoDe}>Começo do serviço</Label>
                    <Input id={campoDe} type="time" className="w-36 font-mono" value={c.servicoDe} onChange={(ev) => mudar({ servicoDe: ev.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={campoAte}>Fim do serviço</Label>
                    <Input id={campoAte} type="time" className="w-36 font-mono" value={c.servicoAte} onChange={(ev) => mudar({ servicoAte: ev.target.value })} />
                  </div>
                </div>
              )}
            </Secao>
            <Secao titulo="Faixa">
              <div className="space-y-1.5">
                <Label htmlFor={campoDoLimite}>{`${tipo.id === 'quente' ? 'No mínimo' : 'No máximo'}, em °C (opcional)`}</Label>
                <div className="flex max-w-60 gap-2">
                  <Input id={campoDoLimite} inputMode="decimal" autoComplete="off" className="min-w-0 flex-1 font-mono" value={c.limite} onChange={(ev) => mudar({ limite: limparGrau(ev.target.value) })} />
                  {/* O teclado de números do celular não tem o sinal de menos. */}
                  <Button type="button" variant="outline" className="font-mono text-lg" aria-label="Trocar o sinal da faixa: menos ou mais" onClick={() => mudar({ limite: trocarOSinal(c.limite) })}>
                    +/−
                  </Button>
                </div>
                <p className={`break-words ${texto2}`}>{`Em branco: ${tipo.temDeFicar.charAt(0).toLowerCase()}${tipo.temDeFicar.slice(1)}. Você pode apertar, e não afrouxar.`}</p>
              </div>
              <RegraComFonte regra={tipo.regra} />
            </Secao>
          </>
        )}
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
      </div>
    </Gaveta>
  );
}

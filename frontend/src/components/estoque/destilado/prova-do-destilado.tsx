'use client';

import { useId, useState } from 'react';
import {
  LOTE_MAXIMO, comMedida, erroNaChave, faltaNaProva, quemEmitiu, sinaisDaOrigem, textoDePedirANota, textoDoQueFalta,
  type CamposDaProva, type LinhaDoDestilado, type PessoaDaEquipe, type VendedorDaLinha,
} from '@/lib/destilado';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { cn } from '@/lib/utils';
import { CampoDeFoto } from '@/components/compras/campo-de-foto';
import { Campo, copiar } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { ChaveDaNota } from './chave-da-nota';

const Titulo = ({ children }: { children: React.ReactNode }) => <h4 className="font-display text-sm font-bold">{children}</h4>;

/**
 * A ENTRADA DE UM DESTILADO (CF-12; "A bebida destilada" do protótipo): primeiro a chave da nota; conferida, as duas fotos, o lote e quem abriu a caixa.
 * O mesmo bloco serve ao recebimento do pedido e à nota avulsa. Quem trava é o servidor: aqui a pessoa sabe antes o que falta. "Devolver" está sempre
 * à mão, porque o lacre torto só se vê depois da chave.
 */
export function ProvaDoDestilado({ id, linha, quantidade, custo, vendedor, pessoas, campos, seDevolver, ocupado, aoMudar, aoDevolver }: {
  /** Quem abre o bloco leva o foco à faixa dele: `<id>-faixa`. */
  id: string;
  linha: LinhaDoDestilado;
  /** O que a pessoa diz que chegou, e a quanto: pode já não ser o do pedido. */
  quantidade: number;
  custo: number | null;
  vendedor: VendedorDaLinha | null;
  pessoas: readonly PessoaDaEquipe[];
  campos: CamposDaProva;
  /** O que acontece com o resto do recebimento quando esta bebida volta. */
  seDevolver: string;
  ocupado: boolean;
  aoMudar: (novo: Partial<CamposDaProva>) => void;
  aoDevolver: () => void;
}) {
  const levarOFoco = useLevarOFoco();
  const [pedindo, setPedindo] = useState(false);
  const conferida = !erroNaChave(campos.chave);
  const emitiu = conferida ? quemEmitiu(campos.chave, vendedor) : null;
  const falta = faltaNaProva(campos);
  const sinais = sinaisDaOrigem({ unidade: linha.unidade, anterior: linha.anterior, custo }, vendedor);
  const desconfia = sinais.some((s) => s.alerta);
  // Conferida a nota, só o que ainda pede um olhar fica na tela.
  const comSinais = !conferida || desconfia;

  return (
    <section aria-label={`A nota de ${linha.nome}`} data-destilado={conferida ? 'comnota' : 'semnota'} className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-3 text-sm">
      {emitiu ? (
        <Faixa id={`${id}-faixa`} tom={emitiu.mesmo === false ? 'aviso' : 'ok'} titulo={emitiu.mesmo === false ? 'A chave confere, mas olhe quem emitiu' : 'Nota conferida'} texto={emitiu.frase} />
      ) : (
        <Faixa id={`${id}-faixa`} tom="critico" titulo="Falta a nota. Esta entrada não anda" texto="Destilado sem a chave de 44 números não entra no estoque." />
      )}
      <div className={cn('grid grid-cols-1 gap-4', comSinais && 'lg:grid-cols-2')}>
        <div className="min-w-0 space-y-2">
          <Titulo>A chave da nota</Titulo>
          <ChaveDaNota id={`${id}-chave`} valor={campos.chave} ocupado={ocupado} aoMudar={(chave) => aoMudar({ chave })} aoLer={() => levarOFoco(`${id}-faixa`)} />
        </div>
        {comSinais && (
          <div className="min-w-0 space-y-2">
            <Titulo>{desconfia ? 'Por que desconfiar' : 'De onde ela veio'}</Titulo>
            <Pares>
              {sinais.map((s) => (
                <Par key={s.rotulo} rotulo={s.rotulo}>
                  <span className={s.alerta ? 'font-bold' : undefined}>{s.valor}</span>
                  {s.apoio && <span className={`block text-xs ${texto2}`}>{s.apoio}</span>}
                </Par>
              ))}
            </Pares>
          </div>
        )}
      </div>
      {conferida && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-3">
              <Titulo>As fotos</Titulo>
              <CampoDeFoto nome="foto do lacre" endereco={campos.fotoLacre || null} ocupado={ocupado} semFoto="Sem ela, a bebida não entra."
                aoChegar={(fotoLacre) => aoMudar({ fotoLacre })} aoTirar={() => aoMudar({ fotoLacre: '' })} />
              <CampoDeFoto nome="foto do rótulo com o lote" endereco={campos.fotoRotulo || null} ocupado={ocupado} semFoto="Sem ela, a bebida não entra."
                aoChegar={(fotoRotulo) => aoMudar({ fotoRotulo })} aoTirar={() => aoMudar({ fotoRotulo: '' })} />
              <Campo id={`${id}-lote`} rotulo="Lote">
                <Input id={`${id}-lote`} value={campos.lote} maxLength={LOTE_MAXIMO} disabled={ocupado} autoComplete="off" placeholder="Como está no rótulo" onChange={(e) => aoMudar({ lote: e.target.value })} />
              </Campo>
            </div>
            <div className="min-w-0 space-y-3">
              <Titulo>Quem abriu a caixa</Titulo>
              {([0, 1] as const).map((n) => (
                <Campo key={n} id={`${id}-pessoa-${n}`} rotulo={n ? 'Segunda pessoa' : 'Primeira pessoa'}>
                  <Select id={`${id}-pessoa-${n}`} value={campos.pessoas[n]} disabled={ocupado}
                    onChange={(e) => aoMudar({ pessoas: n ? [campos.pessoas[0], e.target.value] : [e.target.value, campos.pessoas[1]] })}>
                    <option value="">Escolha</option>
                    {pessoas.filter((p) => p.id !== campos.pessoas[n ? 0 : 1]).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </Select>
                </Campo>
              ))}
              <p className={`text-xs ${texto2}`}>
                {pessoas.length < 2 ? 'São duas pessoas da equipe. Cadastre quem falta em Cadastros › Colaboradores.' : 'A orientação é abrir com duas pessoas.'}
              </p>
            </div>
          </div>
          <p>Ao abrir, olhe cada garrafa: lacre torto, erro de escrita no rótulo, embalagem com defeito, cheiro de solvente ou um lote que não bate com o da nota. Achou um destes, devolva.</p>
          <p className="font-semibold">Isto prova de onde a bebida veio. Não diz que ela é segura.</p>
          <p data-falta className={texto2}>{falta.length ? `Ainda falta ${textoDoQueFalta(falta)}.` : 'Está tudo aqui. Confirme o recebimento para dar entrada.'}</p>
        </>
      )}
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-2">
          {!conferida && <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => setPedindo(true)}>Pedir a nota ao vendedor</Button>}
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} aria-describedby={`${id}-devolver`} onClick={aoDevolver}>Devolver</Button>
        </div>
        <p id={`${id}-devolver`} className={`text-xs ${texto2}`}>{seDevolver}</p>
      </div>
      {pedindo && <PedirANota inicial={textoDePedirANota(quantidade, linha.unidade, linha.nome)} aoFechar={() => setPedindo(false)} />}
    </section>
  );
}

/** Só copiado: o vendedor pode nem estar no cadastro, e o Regem não escreve para contato que ninguém conferiu. */
function PedirANota({ inicial, aoFechar }: { inicial: string; aoFechar: () => void }) {
  const id = useId();
  const [texto, setTexto] = useState(inicial);
  const dica = 'O texto é só copiado. Quem manda é você, pelo contato que já conhece.';
  return (
    <Dialogo titulo="Pedir a nota ao vendedor?" aoFechar={aoFechar} fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!texto.trim()} onClick={async () => { if (await copiar(texto, 'Texto copiado.')) aoFechar(); }}>Copiar o texto</Button>
        </>
      }>
      <Campo id={id} rotulo="A mensagem" dica={dica}>
        <textarea id={id} rows={6} className={AREA_DE_TEXTO} value={texto} onChange={(e) => setTexto(e.target.value)} aria-describedby={`${id}-dica`} />
      </Campo>
    </Dialogo>
  );
}

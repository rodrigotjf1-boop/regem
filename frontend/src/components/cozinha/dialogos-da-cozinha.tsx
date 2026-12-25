'use client';

import { useId, useState } from 'react';
import { AREA_DE_TEXTO, Faixa } from '@/components/financeiro/contas/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { apiCozinha } from '@/lib/api-cozinha';
import { emFrase, lerPratos, lerQuantidade, problemaDosPratos, type AbaDaCozinha, type EsfriamentoNaTela, type OleoNaTela, type TipoDoOleo } from '@/lib/cozinha';
import { toast } from '@/lib/toast';
import { Escolha, Quadro, RegraComFonte, useEnvio, type OndeSeMede } from './pecas';

// OS DIÁLOGOS DO QUE ESTÁ NA COZINHA AGORA (protótipo `mockups/regem-seguranca-dos-alimentos.html`): a comida que saiu do fogo, o óleo da
// fritadeira e a amostra do almoço. Pedem o servidor na hora: sem conexão, nada foi anotado, e tentar de novo não anota duas vezes.

type Quadros = { onde: OndeSeMede; aoFechar: () => void; aoMudar: () => void };

/** A comida saiu do fogo: o Regem conta o tempo dela e avisa antes de acabar. */
export function DialogoEsfriar({ onde, aoFechar, aoMudar }: Quadros) {
  const [campoDoNome, campoDaHora] = [useId(), useId()];
  const [nome, setNome] = useState('');
  const [hora, setHora] = useState('');
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro
      titulo="Comida esfriando"
      botao="Anotar"
      pronto={nome.trim().length >= 2}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => apiCozinha.esfriar({ id, lojaId: onde.loja.id, nome: nome.trim(), ...(hora ? { saiuHora: hora } : {}) }))}
    >
      <div className="space-y-1.5">
        <Label htmlFor={campoDoNome}>O que está esfriando?</Label>
        <Input id={campoDoNome} data-foco-inicial maxLength={60} autoComplete="off" value={nome} placeholder="Exemplo: molho da casa" onChange={(e) => setNome(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaHora}>Saiu do fogo às (opcional)</Label>
        <Input id={campoDaHora} type="time" className="max-w-40 font-mono" value={hora} onChange={(e) => setHora(e.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>Sem a hora, conto a partir de agora. Depois de anotar, digo até que hora ela tem de esfriar.</p>
    </Quadro>
  );
}

const EM: Record<string, string> = { litro: 'litros', ml: 'mililitros', kg: 'quilos', grama: 'gramas' };

/** O óleo da fritadeira. Quando a loja escolheu o óleo do estoque, a troca pode dizer quanto entrou. */
export function DialogoDoOleo({ oleo, onde, aoFechar, aoMudar }: Quadros & { oleo: OleoNaTela }) {
  const campo = useId();
  const [tipo, setTipo] = useState<TipoDoOleo | null>(null);
  const [quanto, setQuanto] = useState('');
  /** A troca entrou, e o estoque não baixou: tentar de novo manda o mesmo pedido, que não anota outra troca. */
  const [semBaixa, setSemBaixa] = useState<string | null>(null);
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const { insumo } = oleo;

  function enviar() {
    if (!tipo) return;
    const quantidade = tipo === 'trocou' && insumo ? lerQuantidade(quanto) : undefined;
    if (quantidade === null) return setErro('Escreva quanto entrou só com o número. Exemplo: 7,2.');
    void mandar(
      (id) => apiCozinha.oleo({ id, lojaId: onde.loja.id, tipo, ...(quantidade !== undefined ? { quantidade, unidade: insumo!.unidade } : {}) }),
      (r) => {
        if (r.estoque?.baixou === false) {
          setSemBaixa(r.estoque.motivo ?? 'O estoque não respondeu.');
          return 'fica';
        }
        toast.success(r.estoque?.baixou ? `${r.texto} O estoque baixou.` : r.texto);
      },
    );
  }

  return (
    <Quadro titulo="O óleo da fritadeira" botao={semBaixa ? 'Tentar a baixa de novo' : 'Anotar'} pronto={tipo !== null} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">{oleo.pergunta}</p>
      {semBaixa ? (
        <Faixa tom="aviso" aoVivo titulo="A troca está anotada, e o estoque não baixou">
          {semBaixa}
        </Faixa>
      ) : (
        <>
          <Escolha rotulo="O que foi feito" opcoes={oleo.opcoes as { id: TipoDoOleo; nome: string; texto: string }[]} valor={tipo} aoMudar={setTipo} />
          {tipo === 'trocou' && insumo && (
            <div className="space-y-1.5">
              <Label htmlFor={campo}>{`Quanto entrou de ${emFrase(insumo.nome)}, em ${EM[insumo.unidade] ?? insumo.unidade} (opcional)`}</Label>
              <Input id={campo} inputMode="decimal" autoComplete="off" className="max-w-40 font-mono" value={quanto} placeholder="Exemplo: 7,2" onChange={(e) => setQuanto(e.target.value)} />
            </div>
          )}
          <p className={`break-words ${texto2}`}>{oleo.regra}</p>
        </>
      )}
    </Quadro>
  );
}

type RegraDaAmostra = NonNullable<NonNullable<AbaDaCozinha['naCozinha']>['amostra']>;

/** A amostra de cada prato do almoço por quilo. Nenhuma quantidade vem escrita: ela é a que a pessoa colheu. */
export function DialogoDasAmostras({ regra, onde, aoFechar, aoMudar }: Quadros & { regra: RegraDaAmostra }) {
  const [campoDosPratos, campoDosGramas] = [useId(), useId()];
  const [texto, setTexto] = useState('');
  const [gramas, setGramas] = useState('');
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const pratos = lerPratos(texto);

  function enviar() {
    const problema = problemaDosPratos(pratos);
    if (problema) return setErro(problema);
    if (gramas && !/^\d{1,4}$/.test(gramas)) return setErro('Escreva os gramas só com o número. Exemplo: 100.');
    void mandar((id) => apiCozinha.amostras({ id, lojaId: onde.loja.id, pratos, ...(gramas ? { gramas: Number(gramas) } : {}) }));
  }

  return (
    <Quadro titulo="As amostras do almoço" botao="Anotar" pronto={pratos.length > 0} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1.5">
        <Label htmlFor={campoDosPratos}>Os pratos, um por linha</Label>
        <textarea id={campoDosPratos} data-foco-inicial rows={6} className={AREA_DE_TEXTO} value={texto} placeholder={'Arroz\nFeijão\nFrango grelhado'} onChange={(e) => setTexto(e.target.value)} />
        <p className={texto2} role="status">
          {pratos.length === 0 ? 'Nenhum prato escrito.' : pratos.length === 1 ? '1 prato.' : `${pratos.length} pratos.`}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDosGramas}>{`Quantos gramas de cada (em branco: ${regra.gramas})`}</Label>
        <Input id={campoDosGramas} inputMode="numeric" autoComplete="off" className="max-w-40 font-mono" value={gramas} placeholder={String(regra.gramas)} onChange={(e) => setGramas(e.target.value.replace(/\D/g, '').slice(0, 4))} />
      </div>
      <RegraComFonte regra={regra} />
    </Quadro>
  );
}

/** Anotado por engano. Só sai enquanto está esfriando: o que passou do tempo espera o que foi feito com a comida. */
export function DialogoTirarDaLista({ x, aoFechar, aoMudar }: { x: EsfriamentoNaTela; aoFechar: () => void; aoMudar: () => void }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo={`Tirar da lista: ${emFrase(x.nome)}`} botao="Tirar da lista" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => apiCozinha.tirarDaLista(x.id))}>
      <p className="break-words">É para o que foi anotado por engano. Ela sai daqui e não entra na planilha do mês.</p>
    </Quadro>
  );
}

export function DialogoDescartar({ id, titulo, pratos, aoFechar, aoMudar }: { id: string; titulo: string; pratos: readonly string[]; aoFechar: () => void; aoMudar: () => void }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo={titulo} botao="Descartei" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => apiCozinha.descartarAmostras(id))}>
      <p className="break-words">
        {pratos.length === 1 ? 'A amostra é de' : `As ${pratos.length} amostras são de`} {pratos.map(emFrase).join(', ')}.
      </p>
      <p className="break-words">Fica anotado que você descartou, com a hora de agora.</p>
    </Quadro>
  );
}

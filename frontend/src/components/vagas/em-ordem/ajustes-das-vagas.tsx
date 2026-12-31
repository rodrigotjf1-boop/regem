'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';
import { DIAS_SEM_RESPOSTA, LEMBRETES, PESOS, type AjustesDasVagas, type Lembrete, type Peso } from '@/lib/vagas-em-ordem';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';

// OS AJUSTES DAS VAGAS (só do presidente), pelo botão "Ajustes" da parte "Vagas abertas". O que tem cadeado não se desliga: quem aprova é uma pessoa,
// e o que a lei não deixa contar nunca conta. Só o que mudou vai à porta (V16).

const ID = 'vagas-ajustes';
const travado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'As vagas',
    itens: [
      { id: 'peso', rotulo: 'O que pesa mais na ordem', ajuda: 'A ordem de todas as vagas abertas muda na hora.', tipo: 'selecao', palavras: 'experiência horário nota', opcoes: PESOS.map((p) => ({ v: p.v, rotulo: p.rotulo })) },
      {
        id: 'diasSemResposta', rotulo: 'Avisar de ficha sem resposta', ajuda: 'Também é o prazo para quem recebeu o convite.', tipo: 'selecao',
        opcoes: DIAS_SEM_RESPOSTA.map((n) => ({ v: String(n), rotulo: `Depois de ${n} dias` })),
      },
      { id: 'lembrete', rotulo: 'Lembrar a pessoa da entrevista', ajuda: 'Sai pelo WhatsApp da loja, para quem escolheu o horário.', tipo: 'selecao', opcoes: LEMBRETES.map((x) => ({ v: x.v, rotulo: x.rotulo })) },
      { id: 'decidir', rotulo: 'Aprovar ou recusar', tipo: 'livre', palavras: 'PIN decisão', desenhar: travado('Só uma pessoa, com o PIN') },
      { id: 'nunca', rotulo: 'Sexo, idade, foto, bairro e saúde', tipo: 'livre', desenhar: travado('Nunca contam') },
    ],
  },
];

const naTela = (a: AjustesDasVagas): Valores => ({ peso: a.peso, diasSemResposta: String(a.diasSemResposta), lembrete: a.lembrete });
/** Só o que mudou, no formato da porta. */
const corpo = (mudaram: readonly string[], v: Valores): { peso?: Peso; diasSemResposta?: number; lembrete?: Lembrete } => ({
  ...(mudaram.includes('peso') ? { peso: v.peso as Peso } : {}),
  ...(mudaram.includes('diasSemResposta') ? { diasSemResposta: Number(v.diasSemResposta) } : {}),
  ...(mudaram.includes('lembrete') ? { lembrete: v.lembrete as Lembrete } : {}),
});

export function GavetaDosAjustesDasVagas({ ajustes, aoSalvo, aoReler, aoFechar, voltarPara }: {
  ajustes: AjustesDasVagas;
  /** Gravou: a parte lê de novo, porque a ordem pode ter mudado. */
  aoSalvo: () => void;
  /** Outra pessoa mudou no meio: fecha e lê de novo. */
  aoReler: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const [versao, setVersao] = useState(ajustes.versao);
  const [salvos, setSalvos] = useState<Valores>(() => naTela(ajustes));
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [saindo, setSaindo] = useState(false);
  const mudaram = alterados(GRUPOS, valores, salvos);
  const irPara = useLevarOFoco();

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novos = await apiVagasEmOrdem.salvarAjustes(versao, corpo(mudaram, valores));
      const gravados = naTela(novos);
      setVersao(novos.versao);
      setSalvos(gravados);
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, gravados));
      toast.success('Ajustes salvos.');
      irPara(`${ID}-titulo`, true);
      aoSalvo();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM') {
        toast.error(handleApiError(e), 9000);
        return aoReler();
      }
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Gaveta titulo="Ajustes das vagas" aoFechar={() => (mudaram.length ? setSaindo(true) : aoFechar())} voltarPara={voltarPara} media>
        <Ajustes
          id={ID}
          titulo="Vagas abertas"
          grupos={GRUPOS}
          valores={valores}
          salvos={salvos}
          aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
          aoSalvar={() => void salvar()}
          aoDescartar={() => {
            setValores(salvos);
            setErro('');
            irPara(`${ID}-titulo`, true);
          }}
          salvando={salvando}
          erro={erro}
        />
      </Gaveta>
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
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </>
  );
}

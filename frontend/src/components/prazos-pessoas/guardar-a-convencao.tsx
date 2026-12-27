'use client';

import { useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { apiVencimentos, type OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { plural, type FormularioDaConvencao, type SindicatoNaTela } from '@/lib/prazos-pessoas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoLeitor } from '@/components/vencimentos/leitor/gaveta-do-leitor';
import { Faixa } from './pecas';

// POR ONDE A CONVENÇÃO ENTRA (DP-10): o PDF lido agora pelo leitor de documentos, um papel que já está em Vencimentos ou preenchida à mão. O
// papel mora em Vencimentos, com os outros da loja; aqui ele é ligado às lojas que seguem a convenção. Nos três caminhos, quem confere é a pessoa.

/** Os papéis de convenção que nenhuma convenção guardada usa ainda. */
export const papeisLivres = (f: FormularioDaConvencao) => f.papeis.filter((p) => !p.de);
/** Só dá para preencher à mão? Então não há o que perguntar. */
export const soAMao = (s: Pick<SindicatoNaTela, 'leitorLigado' | 'formulario'>): boolean => !s.leitorLigado && !!s.formulario && !papeisLivres(s.formulario).length;

function Jeito({ titulo, children, desligado, foco = false, aoEscolher }: { titulo: string; children: React.ReactNode; desligado: boolean; foco?: boolean; aoEscolher: () => void }) {
  return (
    <button
      type="button"
      disabled={desligado}
      onClick={aoEscolher}
      className="block w-full min-w-0 rounded-md border border-input bg-card p-3 text-left text-sm hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      {...(foco ? { 'data-foco-inicial': true } : {})}
    >
      <b className="block break-words">{titulo}</b>
      <span className={`block break-words ${texto2}`}>{children}</span>
    </button>
  );
}

export function GuardarAConvencao({
  s,
  formulario: f,
  voltarPara,
  aoFechar,
  aoReler,
  aoSeguir,
}: {
  s: SindicatoNaTela;
  formulario: FormularioDaConvencao;
  voltarPara: string;
  aoFechar: () => void;
  /** O leitor guardou um papel: o que se leu de novo. */
  aoReler: (novo: SindicatoNaTela) => void;
  /** Abre o formulário, com o papel escolhido ou sem nenhum. `agora`: a leitura em que ele está. */
  aoSeguir: (papelId: string | null, agora: SindicatoNaTela) => void;
}) {
  const [leitor, setLeitor] = useState<OpcoesDeVencimentos | null>(null);
  const [esperando, setEsperando] = useState('');
  const [erro, setErro] = useState('');
  /** Ao abrir o leitor: os papéis que já existiam. E se ele guardou algum. */
  const deAntes = useRef(new Set<string>());
  const guardou = useRef(false);
  const livres = papeisLivres(f);

  const abrirOLeitor = async () => {
    setErro('');
    guardou.current = false;
    deAntes.current = new Set(f.papeis.map((p) => p.id));
    setEsperando('Abrindo o leitor de documentos…');
    try {
      const opcoes = await apiVencimentos.opcoes();
      if (opcoes.leitor) setLeitor(opcoes);
      else setErro('O leitor de documentos está desligado agora. Preencha à mão, ou guarde o PDF em Vencimentos.');
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui abrir o leitor de documentos agora. Tente de novo.'));
    } finally {
      setEsperando('');
    }
  };

  /** O leitor fechou: o papel que ele guardou segue para o formulário. Nada guardado, volta a esta pergunta. */
  const depoisDoLeitor = async (papelId: string | null) => {
    setLeitor(null);
    if (!papelId && !guardou.current) return;
    setEsperando('Trazendo o papel guardado…');
    try {
      const novo = await apiPrazos.sindicato();
      const achado = papelId ?? novo.formulario?.papeis.find((p) => !p.de && !deAntes.current.has(p.id))?.id;
      aoReler(novo);
      if (achado) aoSeguir(achado, novo);
    } catch (e) {
      setErro(handleApiError(e, 'O papel ficou guardado em Vencimentos, mas não consegui trazê-lo agora. Feche e abra de novo.'));
    } finally {
      setEsperando('');
    }
  };

  if (leitor?.leitor)
    return (
      <GavetaDoLeitor
        opcoes={leitor}
        leitor={leitor.leitor}
        origem={{ de: 'novo', tipo: 'convencao' }}
        aoFechar={() => void depoisDoLeitor(null)}
        aoMudar={() => {
          guardou.current = true;
        }}
        aoVer={(id) => void depoisDoLeitor(id)}
      />
    );
  return (
    <Dialogo
      titulo="Guardar a convenção"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="break-words">Por onde ela entra? Em qualquer caminho, nada vale antes de você conferir campo a campo.</p>
        {s.leitorLigado && (
          <Jeito titulo="Ler o PDF agora" desligado={!!esperando} foco aoEscolher={() => void abrirOLeitor()}>
            O leitor de documentos tira as cláusulas, e o PDF fica guardado em Vencimentos.
          </Jeito>
        )}
        {livres.map((p, i) => (
          <Jeito key={p.id} titulo={`Usar "${p.nome}"`} desligado={!!esperando} foco={!s.leitorLigado && i === 0} aoEscolher={() => aoSeguir(p.id, s)}>
            {p.itens.length ? `Já está em Vencimentos, com ${plural(p.itens.length, 'item lido', 'itens lidos')}.` : 'Já está em Vencimentos, ainda sem ser lido.'}
          </Jeito>
        ))}
        <Jeito titulo="Preencher à mão" desligado={!!esperando} aoEscolher={() => aoSeguir(null, s)}>
          Você copia o que ela diz, com o número da cláusula. Dá para juntar o papel depois.
        </Jeito>
        <p role="status" className={esperando ? texto2 : 'sr-only'}>
          {esperando}
        </p>
        {erro && (
          <Faixa tom="crit" aoVivo>
            {erro}
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

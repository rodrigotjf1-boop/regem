'use client';

import { useId, useState } from 'react';
import { BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { CorpoDaGaveta, Dica, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { diaInteiro, DO_CURSO, type PessoaDoSalao } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { mudouNoMeio } from './pecas';

// O CURSO DE UMA PESSOA (a ajuda à mulher em risco): o dia que está no certificado, até quando vale e quem anotou. O curso de boas práticas da
// cozinha e os treinos de máquina são outros.

export function CursoDaPessoa({
  pessoa,
  lojaId,
  hoje,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  pessoa: { id: string; nome: string };
  lojaId: string;
  hoje: string;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const campo = useId();
  const envio = useEnvio();
  const { estado, g, carregar, trocar } = useGaveta(() => apiSalao.pessoa(pessoa.id, lojaId), 'Não consegui abrir o curso agora.');
  const [dia, setDia] = useState('');
  const pronto = !!g?.podeGravar && !!dia && dia <= hoje && dia !== g.curso?.dia;
  const mudou = (e: Parameters<typeof mudouNoMeio>[0]) => mudouNoMeio(e, { reler: aoMudar, aoFechar });
  const gravou = (frase: string) => (p: PessoaDoSalao) => {
    toast.success(frase);
    setDia('');
    trocar(p);
    aoMudar();
  };
  const anotar = () => {
    if (!pronto) return;
    const corpo = { lojaId, dia };
    void envio.mandar(corpo, (id) => apiSalao.anotarCurso(pessoa.id, { ...corpo, id }), gravou('Curso anotado.'), mudou);
  };
  const desfazer = (curso: string) => void envio.mandar({ desfazer: curso }, () => apiSalao.desfazerCurso(curso, { lojaId }), gravou('Desfeito.'), mudou);

  return (
    <Dialogo
      titulo="O curso"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {g?.podeGravar && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={anotar}>
              {envio.enviando ? 'Um instante…' : 'Guardar'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words font-semibold">{pessoa.nome}</p>
        <CorpoDaGaveta estado={estado} lendo="Abrindo o curso" tentar={carregar}>
          {(p) => (
            <>
              <Selo tom={DO_CURSO[p.situacao].tom}>{DO_CURSO[p.situacao].rotulo}</Selo>
              {p.curso && (
                <>
                  <Pares>
                    <Par rotulo="Fez em">{diaInteiro(p.curso.dia)}</Par>
                    <Par rotulo="Vale até">{diaInteiro(p.curso.vence)}</Par>
                    {p.curso.porNome && <Par rotulo="Quem anotou">{p.curso.porNome}</Par>}
                  </Pares>
                  {p.podeGravar && (
                    <Button type="button" size="sm" variant="outline" disabled={envio.enviando} onClick={() => desfazer(p.curso!.id)}>
                      Desfazer esta anotação
                    </Button>
                  )}
                </>
              )}
              {p.podeGravar && (
                <div className="space-y-1">
                  <Label htmlFor={`${campo}-dia`}>O dia que está no certificado</Label>
                  <Input id={`${campo}-dia`} type="date" max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} className="min-w-0 max-w-56" />
                </div>
              )}
              <Dica>É o curso de ajuda à mulher em risco, e vale por um ano. O de boas práticas da cozinha é outro.</Dica>
            </>
          )}
        </CorpoDaGaveta>
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

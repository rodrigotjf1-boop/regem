import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// TODA PORTA QUE GRAVA NO CADASTRO DE UMA PESSOA DIZ POR QUE PODE (V96). O cadastro (`colaborador`) guarda o acesso: a senha, o
// PIN, o perfil, o bloqueio. A regra é uma só: quem muda o acesso de OUTRA pessoa está acima do nível que vale dela
// (`podeEditarNivel` ou `exigirAcimaDaPessoa`). Uma porta nova que grave na tabela e não esteja aqui reprova: ponha-a na lista
// com o motivo e, se ela é uma pessoa mexendo em outra, com a régua no código e o teste dela.

const RAIZ = join(__dirname, '..');
const GRAVA = /\.(update|insert|delete)\(colaborador\)|\b(update|insert into|delete from)\s+colaborador\b(?!_)/;
const REGUA = /podeEditarNivel\(|podeCriarNivel\(|exigirAcimaDaPessoa\(/;

type Motivo = 'regua' | 'a-propria-pessoa' | 'rotina' | 'empresa-nova' | 'carimbo';
const PORTAS: Record<string, { motivo: Motivo; porque: string }> = {
  'auth/auth.service.ts': { motivo: 'a-propria-pessoa', porque: 'a conta nova e a senha de quem está entrando ou trocando a dela' },
  'modules/admissao/admissao.service.ts': { motivo: 'regua', porque: 'encerrar a admissão deixa a pessoa inativa' },
  'modules/atendente/avaliacao/empresa-de-avaliacao.ts': { motivo: 'empresa-nova', porque: 'a empresa de teste da avaliação do atendente' },
  'modules/colaborador/colaborador.service.ts': { motivo: 'regua', porque: 'criar, editar, excluir, acesso e senha' },
  'modules/colaborador/prefs.service.ts': { motivo: 'a-propria-pessoa', porque: 'as preferências de tela de quem está logado' },
  'modules/desligamento/desligamento.service.ts': { motivo: 'regua', porque: 'registrar o desligamento' },
  'modules/desligamento/desligamento-rotina.service.ts': { motivo: 'rotina', porque: 'o fim do acesso depois do último dia já registrado' },
  'modules/ponto/ponto.service.ts': { motivo: 'carimbo', porque: 'só o dia em que o espelho do ponto foi ao contador' },
};

function arquivosQueGravam(): string[] {
  const achados: string[] = [];
  const andar = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) andar(p);
      else if (n.endsWith('.ts') && !n.endsWith('.spec.ts') && !n.endsWith('-spec.ts')) {
        const semComentario = readFileSync(p, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, ' ')
          .replace(/^\s*\/\/.*$/gm, ' ');
        if (GRAVA.test(semComentario)) achados.push(p.replace(/\\/g, '/').replace(`${RAIZ.replace(/\\/g, '/')}/`, ''));
      }
    }
  };
  andar(RAIZ);
  return achados.sort();
}

describe('quem grava no cadastro de uma pessoa', () => {
  const gravam = arquivosQueGravam();

  it('toda porta está classificada, e a lista não guarda porta que saiu', () => {
    expect(gravam).toEqual(Object.keys(PORTAS).sort());
  });

  it('a porta em que uma pessoa mexe em outra confere o nível de quem age', () => {
    const semRegua = Object.entries(PORTAS)
      .filter(([arquivo, p]) => p.motivo === 'regua' && !REGUA.test(readFileSync(join(RAIZ, arquivo), 'utf8')))
      .map(([arquivo]) => arquivo);
    expect(semRegua).toEqual([]);
  });
});

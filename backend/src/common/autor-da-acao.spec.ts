import { idDoAutor, nomeDoAutor } from './autor-da-acao';

// O id de quem age vai a colunas `uuid`: o da sessão de suporte (`sup:<técnico>`) não é de colaborador e derrubava a gravação.
describe('quem fez, na hora de gravar', () => {
  const ID = '11111111-2222-4333-8444-555555555555';

  it('a pessoa da loja: o id e o nome dela', () => {
    expect(idDoAutor({ colaboradorId: ID, nome: 'Ana Souza' })).toBe(ID);
    expect(nomeDoAutor({ colaboradorId: ID, nome: 'Ana Souza' })).toBe('Ana Souza');
  });

  it('o técnico da DMS: sem id, com o nome de suporte', () => {
    const suporte = { colaboradorId: `sup:${ID}`, suporte: { sessaoId: ID, tecnicoId: ID, nome: 'Téc. Lima' } };
    expect(idDoAutor(suporte)).toBeNull();
    expect(nomeDoAutor(suporte)).toBe('Suporte da DMS (Téc. Lima)');
    expect(nomeDoAutor({ ...suporte, suporte: { sessaoId: ID, tecnicoId: ID, nome: null } })).toBe('Suporte da DMS');
  });

  it('sem pessoa: nulo nos dois', () => {
    expect(idDoAutor({ colaboradorId: undefined })).toBeNull();
    expect(idDoAutor({ colaboradorId: '' })).toBeNull();
    expect(nomeDoAutor({})).toBeNull();
  });
});

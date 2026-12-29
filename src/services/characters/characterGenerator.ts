export interface GeneratedCharacterFields {
  name: string;
  role: string;
  physicalDescription: string;
  stylePrompt: string;
  negativePrompt: string;
  voiceId: string;
  voiceNotes: string;
}

export interface GenerateCharacterRequest {
  prompt: string;
  mode: 'create' | 'adjust';
  currentCharacter?: Partial<GeneratedCharacterFields>;
}

export async function generateCharacterFromText(
  payload: GenerateCharacterRequest
): Promise<GeneratedCharacterFields> {
  const response = await fetch('/api/characters/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as {
    character?: GeneratedCharacterFields;
    error?: string;
  };

  if (!response.ok || !data.character) {
    throw new Error(
      data.error || 'Não foi possível gerar os campos do personagem a partir do texto.'
    );
  }

  return data.character;
}

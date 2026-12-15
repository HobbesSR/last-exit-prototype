from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

folder = Path('docs/reports/issue-1882')
themes = ['signature', 'neonAftermath', 'sodiumGraveyard', 'deadMall', 'broadcastLockdown']
for place in ['bright', 'quiet']:
    for zoom in ['1.12', '0.5', '0.2']:
        sheet = Image.new('RGB', (900, 1350), 'white')
        draw = ImageDraw.Draw(sheet)
        for index, theme in enumerate(themes):
            image = Image.open(folder / f'{theme}-{place}-{zoom}.png').convert('RGB').resize((450, 250))
            y = index * 270
            draw.text((5, y), theme, fill='black')
            sheet.paste(image, (0, y + 20))
            sheet.paste(ImageOps.grayscale(image).convert('RGB'), (450, y + 20))
        sheet.save(folder / f'sheet-{place}-{zoom}.png')

for zoom in ['1.12', '0.5', '0.2']:
    pair = Image.new('RGB', (1800, 500))
    for index, name in enumerate(['signature-bright', 'signature-control-bright']):
        image = Image.open(folder / f'{name}-{zoom}.png').convert('RGB')
        pair.paste(image, (index * 900, 0))
    pair.save(folder / f'charger-comparison-{zoom}.png')

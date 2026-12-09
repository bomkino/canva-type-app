# Bundled fonts

The app carries small Latin subsets of these fonts, as base64 WOFF2 in
`bundled.generated.ts`. It uses them only to measure text (line breaks, wrap,
fit, tab leaders). It never shows or installs them. Canva draws the text with
its own copy of each font.

All of them are under the SIL Open Font License 1.1 (`OFL.txt`). The subsets
are Modified Versions. "Lora" and "Playfair Display" are Reserved Font Names,
so their subsets are renamed inside the files ("Measure Serif L" and
"Measure Display P").

| Font | Copyright |
|---|---|
| Anton | Copyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git) |
| Archivo | Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo) |
| Bebas Neue | Copyright 2019 The Bebas Neue Project Authors (https://github.com/dharmatype/Bebas-Neue) |
| DM Sans | Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts) |
| Instrument Serif | Copyright 2022 The Instrument Serif Project Authors (https://github.com/Instrument/instrument-serif) |
| Inter | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) |
| League Spartan | Copyright 2020 The League Spartan Project Authors (https://github.com/theleagueof/league-spartan) |
| Lora | Copyright 2011 The Lora Project Authors (https://github.com/cyrealtype/Lora-Cyrillic), with Reserved Font Name "Lora" |
| Montserrat | Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat) |
| Open Sans | Copyright 2020 The Open Sans Project Authors (https://github.com/googlefonts/opensans) |
| Oswald | Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont) |
| Playfair Display | Copyright 2017 The Playfair Display Project Authors (https://github.com/clauseggers/Playfair-Display), with Reserved Font Name "Playfair Display" |
| Poppins | Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) |

For any other font, people can add their own file under Look › Fonts. It
stays in their browser.

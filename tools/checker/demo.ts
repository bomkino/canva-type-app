// A real, self-contained PDF. The sample and dropped files take the same path.
export function demoPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  const kids: string[] = [];
  const ink = "0.08 0.11 0.11",
    paper = "0.97 0.96 0.91",
    lime = "0.83 0.96 0.35",
    orange = "1 0.36 0.18";
  const print = (x: number, y: number, size: number, value: string, bold = false) =>
    "BT /" + (bold ? "B" : "R") + " " + size + " Tf " + x + " " + y + " Td (" + value + ") Tj ET";
  for (let i = 1; i <= 100; i++) {
    const number = i === 72 ? 71 : i;
    const heading = ["Headlands", "Shoreline", "Afterlight", "Low tide", "Seascapes"][(number - 1) % 5];
    const accent = number % 2 ? lime : orange;
    const path = [
      paper + " rg 0 0 800 450 re f",
      ink + " rg 380 0 420 450 re f",
      print(38, 392, 13, "FIELD NOTES     /     COAST SERIES", true),
      print(36, 250, 51, heading, true),
      print(
        38,
        201,
        19,
        number === 1
          ? "Opening date TBD"
          : number === 24
            ? "From the the archive"
            : number === 48
              ? "Curated by {title}"
              : "A study in light and water",
      ),
      print(38, 168, number === 96 ? 8 : 15, "Edition " + String(number).padStart(3, "0")),
      ink + " RG 38 62 m 338 62 l S",
      print(38, 34, 12, "COASTAL OBSERVATORY", true),
      print(285, 34, 12, number + " / 100"),
      accent +
        " rg 590 404 m 683 404 758 329 758 236 c 758 143 683 68 590 68 c 497 68 422 143 422 236 c 422 329 497 404 590 404 c f",
      ink + " rg 380 0 420 190 re f",
      paper + " RG 1 w",
    ];
    for (let j = 0; j < 19; j++) {
      const y = 12 + j * 9;
      const bend = 18 + 15 * Math.sin(number * 0.25 + j * 0.1);
      path.push(
        "380 " +
          y +
          " m 480 " +
          (y + bend) +
          " 515 " +
          (y - bend) +
          " 590 " +
          y +
          " c 690 " +
          (y + bend) +
          " 730 " +
          (y - bend) +
          " 800 " +
          y +
          " c S",
      );
    }
    const stream = path.join("\n") + "\n";
    const id = objects.length + 1;
    kids.push(id + " 0 R");
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 450] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents " +
        (id + 1) +
        " 0 R >>",
    );
    objects.push("<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream");
  }
  objects[1] = "<< /Type /Pages /Count 100 /Kids [" + kids.join(" ") + "] >>";
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((o, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  pdf += xref + "trailer\n<< /Root 1 0 R /Size " + (objects.length + 1) + " >>\nstartxref\n" + pdf.length + "\n%%EOF";
  return new TextEncoder().encode(pdf);
}

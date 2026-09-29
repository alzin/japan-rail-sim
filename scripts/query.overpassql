[out:json][timeout:180];
(
  way["railway"="rail"]["name"="山手線"](35.60,139.65,35.80,139.80);
  node["railway"="station"]["name"](35.60,139.65,35.80,139.80)["station"!="subway"];
);
out body;
>;
out skel qt;

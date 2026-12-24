//! The XML property lists usbmuxd speaks: a writer and a reader for the plist value types,
//! nothing more of XML.

use base64::Engine as _;

use crate::error::{Error, Result};

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Plist {
    Dict(Vec<(String, Plist)>),
    Array(Vec<Plist>),
    String(String),
    Integer(i64),
    Real(f64),
    Bool(bool),
    Data(Vec<u8>),
    Date(String),
}

impl Plist {
    pub(crate) fn get(&self, key: &str) -> Option<&Plist> {
        match self {
            Self::Dict(entries) => entries.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub(crate) fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(s) => Some(s),
            _ => None,
        }
    }

    pub(crate) fn as_int(&self) -> Option<i64> {
        match self {
            Self::Integer(n) => Some(*n),
            _ => None,
        }
    }

    pub(crate) fn as_array(&self) -> Option<&[Plist]> {
        match self {
            Self::Array(items) => Some(items),
            _ => None,
        }
    }

    pub(crate) fn to_xml(&self) -> String {
        let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n");
        self.write(&mut out);
        out.push_str("\n</plist>\n");
        out
    }

    fn write(&self, out: &mut String) {
        match self {
            Self::Dict(entries) => {
                out.push_str("<dict>");
                for (k, v) in entries {
                    out.push_str(&format!("<key>{}</key>", escape(k)));
                    v.write(out);
                }
                out.push_str("</dict>");
            }
            Self::Array(items) => {
                out.push_str("<array>");
                items.iter().for_each(|v| v.write(out));
                out.push_str("</array>");
            }
            Self::String(s) => out.push_str(&format!("<string>{}</string>", escape(s))),
            Self::Integer(n) => out.push_str(&format!("<integer>{n}</integer>")),
            Self::Real(n) => out.push_str(&format!("<real>{n}</real>")),
            Self::Bool(b) => out.push_str(if *b { "<true/>" } else { "<false/>" }),
            Self::Data(d) => out.push_str(&format!("<data>{}</data>", base64::engine::general_purpose::STANDARD.encode(d))),
            Self::Date(d) => out.push_str(&format!("<date>{}</date>", escape(d))),
        }
    }

    pub(crate) fn parse(xml: &str) -> Result<Plist> {
        let mut r = Reader { rest: xml };
        r.skip_prolog();
        let (name, empty) = r.open_tag()?;
        if name != "plist" || empty {
            return Err(bad("no <plist> element"));
        }
        let value = r.value()?;
        r.close_tag("plist")?;
        Ok(value)
    }
}

fn bad(what: &str) -> Error {
    Error::Protocol(format!("property list: {what}"))
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn unescape(s: &str) -> Result<String> {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let end = rest[i..].find(';').ok_or_else(|| bad("unterminated entity"))? + i;
        let entity = &rest[i + 1..end];
        let c = match entity {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ => {
                let code = entity.strip_prefix("#x").map(|h| u32::from_str_radix(h, 16)).or_else(|| entity.strip_prefix('#').map(|d| d.parse()));
                code.and_then(|c| c.ok()).and_then(char::from_u32).ok_or_else(|| bad("unknown entity"))?
            }
        };
        out.push(c);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

struct Reader<'a> {
    rest: &'a str,
}

impl Reader<'_> {
    fn skip_space(&mut self) {
        self.rest = self.rest.trim_start();
    }

    /// Skips the XML declaration, the doctype and comments.
    fn skip_prolog(&mut self) {
        loop {
            self.skip_space();
            let end = if self.rest.starts_with("<?") {
                self.rest.find("?>").map(|i| i + 2)
            } else if self.rest.starts_with("<!--") {
                self.rest.find("-->").map(|i| i + 3)
            } else if self.rest.starts_with("<!") {
                self.rest.find('>').map(|i| i + 1)
            } else {
                None
            };
            match end {
                Some(i) => self.rest = &self.rest[i..],
                None => return,
            }
        }
    }

    /// The next opening tag's name and whether it closes itself (`<true/>`).
    fn open_tag(&mut self) -> Result<(String, bool)> {
        self.skip_prolog();
        let body = self.rest.strip_prefix('<').ok_or_else(|| bad("expected a tag"))?;
        let end = body.find('>').ok_or_else(|| bad("unterminated tag"))?;
        let tag = &body[..end];
        self.rest = &body[end + 1..];
        let empty = tag.ends_with('/');
        let name = tag.trim_end_matches('/').split_whitespace().next().unwrap_or_default();
        if name.starts_with('/') {
            return Err(bad("unexpected closing tag"));
        }
        Ok((name.to_string(), empty))
    }

    fn close_tag(&mut self, name: &str) -> Result<()> {
        self.skip_prolog();
        let rest = self.rest.strip_prefix("</").and_then(|r| r.strip_prefix(name)).map(str::trim_start).and_then(|r| r.strip_prefix('>'));
        self.rest = rest.ok_or_else(|| bad(&format!("expected </{name}>")))?;
        Ok(())
    }

    fn at_close(&mut self, name: &str) -> bool {
        self.skip_prolog();
        self.rest.starts_with("</") && self.rest[2..].starts_with(name)
    }

    /// The text up to `</name>`, unescaped.
    fn text(&mut self, name: &str, empty: bool) -> Result<String> {
        if empty {
            return Ok(String::new());
        }
        let end = self.rest.find('<').ok_or_else(|| bad("unterminated text"))?;
        let text = unescape(&self.rest[..end])?;
        self.rest = &self.rest[end..];
        self.close_tag(name)?;
        Ok(text)
    }

    fn value(&mut self) -> Result<Plist> {
        let (name, empty) = self.open_tag()?;
        Ok(match name.as_str() {
            "dict" => {
                let mut entries = Vec::new();
                if !empty {
                    while !self.at_close("dict") {
                        let (k, k_empty) = self.open_tag()?;
                        if k != "key" {
                            return Err(bad("dict entry without a key"));
                        }
                        let key = self.text("key", k_empty)?;
                        entries.push((key, self.value()?));
                    }
                    self.close_tag("dict")?;
                }
                Plist::Dict(entries)
            }
            "array" => {
                let mut items = Vec::new();
                if !empty {
                    while !self.at_close("array") {
                        items.push(self.value()?);
                    }
                    self.close_tag("array")?;
                }
                Plist::Array(items)
            }
            "true" | "false" => {
                if !empty {
                    self.close_tag(&name)?;
                }
                Plist::Bool(name == "true")
            }
            "string" => Plist::String(self.text("string", empty)?),
            "date" => Plist::Date(self.text("date", empty)?),
            "integer" => Plist::Integer(self.text("integer", empty)?.trim().parse().map_err(|_| bad("bad integer"))?),
            "real" => Plist::Real(self.text("real", empty)?.trim().parse().map_err(|_| bad("bad real"))?),
            "data" => {
                let text: String = self.text("data", empty)?.chars().filter(|c| !c.is_ascii_whitespace()).collect();
                Plist::Data(base64::engine::general_purpose::STANDARD.decode(text).map_err(|_| bad("bad data"))?)
            }
            other => return Err(bad(&format!("unknown element <{other}>"))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_round_trip() {
        let v = Plist::Dict(vec![
            ("MessageType".into(), Plist::String("Connect".into())),
            ("Name".into(), Plist::String("a < b & \"c\"".into())),
            ("DeviceID".into(), Plist::Integer(-3)),
            ("Speed".into(), Plist::Real(480.5)),
            ("Flags".into(), Plist::Array(vec![Plist::Bool(true), Plist::Bool(false), Plist::Array(vec![]), Plist::Dict(vec![])])),
            ("Blob".into(), Plist::Data(vec![0, 1, 254, 255])),
            ("When".into(), Plist::Date("2026-12-22T08:00:00Z".into())),
            ("Empty".into(), Plist::String(String::new())),
        ]);
        assert_eq!(Plist::parse(&v.to_xml()).unwrap(), v);
    }

    #[test]
    fn usbmuxd_device_list_parses() {
        let v = Plist::parse(include_str!("../tests/fixtures/usbmuxd-devices.plist")).unwrap();
        let list = v.get("DeviceList").and_then(Plist::as_array).unwrap();
        assert_eq!(list.len(), 2);
        let props = list[0].get("Properties").unwrap();
        assert_eq!(props.get("SerialNumber").and_then(Plist::as_str), Some("00008110-001A2B3C4D5E801E"));
        assert_eq!(props.get("ConnectionType").and_then(Plist::as_str), Some("USB"));
        assert_eq!(list[0].get("DeviceID").and_then(Plist::as_int), Some(3));
    }

    #[test]
    fn broken_documents_are_refused() {
        for doc in ["", "<plist><dict><key>a</key></plist>", "<plist><integer>x</integer></plist>", "<plist><weird/></plist>", "<plist><string>&bogus;</string></plist>"] {
            assert!(Plist::parse(doc).is_err(), "{doc}");
        }
        assert_eq!(Plist::parse("<plist><string>&#x41;&#66;</string></plist>").unwrap(), Plist::String("AB".into()));
    }
}

package com.circleup.location.entity;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "pins")
public class PinEntity {
    @Id
    private UUID id;
    @MapsId @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "id")
    private LocationShareEntity share;
    private double lat;
    private double lng;
    private String label;

    protected PinEntity() {}

    public PinEntity(LocationShareEntity share, double lat, double lng, String label) {
        this.share = share;
        this.lat = lat;
        this.lng = lng;
        this.label = label;
    }

    public UUID getId() { return id; }
    public LocationShareEntity getShare() { return share; }
    public double getLat() { return lat; }
    public double getLng() { return lng; }
    public String getLabel() { return label; }
}
